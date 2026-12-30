#!/usr/bin/env bash
# Tests of hooks/guard.mjs, section 2 (a pipe that eats the exit code), section 7 (EnterWorktree from a subagent),
# section 8 (an implementer that polls CI) and section 9 (a wait that holds the main Session's turn). Section 2 judges each simple command: a check that is itself a stage before a
# `|` with no pipefail set earlier is refused, and so is a check inside a group piped as a whole unless its output goes
# to a file and the next command reads `$?`; a saved exit code, a `|` inside quotes and a check word among the arguments
# of a command that only reads pass, and so do both forms the refusal offers. A substitution, a shell's -c script and
# eval's words are judged as lines of their own. The sample (guard-pipe-sample.jsonl: commands the old section refused,
# every 35th of a month's refusals, each labelled by hand) is replayed: every command labelled deny is refused, every one
# labelled allow passes, and at most 15 % are refused. The property against main (guard-pipe-corpus.jsonl: every command
# quoted in the review verdicts of this rule and the reviewers' command sets, plus the sample; main's verdict recorded as
# data): a command main refuses is refused unless its line names why the exit code survives, from a closed list, and a
# command main lets through is refused only when marked stricter. The shell of the call (CLAUDE_GUARD_SHELL) is zsh, as
# for the Bash tool on a Mac, unless a case names bash, Git Bash or another shell: only that shell's spelling of the
# first stage's code is read. A Monitor command meets no pipe rule. Section 7: a subagent in its worktree or at the repository root is
# told the next step, the main Session passes. Section 8: worfy:implementer (by agent_id) and worfy-implementer (Codex)
# are refused gh run watch and a loop over gh pr checks, gh run view or gh pr view; one look, the main Session and other
# agents pass. Section 9: the main Session's foreground Bash call is refused gh run watch, gh pr checks --watch, watch … gh,
# land --watch, and a loop with a sleep at a timeout over 120000; run_in_background: true, a subagent, Codex, Monitor, a
# headless `claude -p` and a Claude Code without background commands pass. The texts of skills/: no block and no command
# in them waits in the foreground. Every refusal is logged under its rule id (WORFY_GUARD_LOG).
# Each rule has a check of its own: a copy of the hooks (HOOKS_DIR) with one rule taken out fails at least one.
# Run: bash harness/hooks/tests/guard-pipe.test.sh; exit code 0 means everything passed.
#
# HOME, HARNESS_HOME, CLAUDE_CONFIG_DIR and the repository are temporary; no network. At the end the test compares the
# real ~/.claude (the Harness parts) and ~/.claude/worfy-harness with a snapshot taken before the run.
set -u
HARNESS="$(cd "$(dirname "$0")/../.." && pwd)"
HOOKS="${HOOKS_DIR:-$HARNESS/hooks}"
GUARD="$HOOKS/guard.mjs"
SAMPLE="$HARNESS/hooks/tests/guard-pipe-sample.jsonl"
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

export HOME="$T/home" HARNESS_HOME="$T/hh" CLAUDE_CONFIG_DIR="$T/claude-config"
unset CLAUDE_GATE_CONFIG CLAUDE_PROFILES_DIR CLAUDE_PROFILE_BIN CLAUDE_TICKET_BIN CLAUDE_SILENT_CHECK_BIN CLAUDE_LAND_BIN \
    CLAUDE_GUARD_HOOK_MS WORFY_GUARD_LOG WORFY_UNATTENDED EVAL_HARNESS_HOME CLAUDE_CODE_ENTRYPOINT CLAUDE_CODE_DISABLE_BACKGROUND_TASKS
export CLAUDE_GATE_RESOLVE="$HOOKS/gate-resolve.mjs"
mkdir -p "$HOME" "$CLAUDE_CONFIG_DIR" "$HARNESS_HOME/gate" "$T/elsewhere"
# R — a main checkout (a .git folder) in no registered project; W — a folder under its .claude/worktrees, as a worktree
# of the Harness layout is (section 7 reads the path, not git).
R="$T/repo"; W="$R/.claude/worktrees/ds-01"
git init -q -b main "$R"
mkdir -p "$W/src"
# L — a linked worktree outside .claude/worktrees: a .git file, no folder.
L="$T/linked"; mkdir -p "$L" && printf 'gitdir: %s\n' "$R/.git/worktrees/linked" >"$L/.git"
printf 'gitdir: %s\n' "$R/.git/worktrees/ds-01" >"$W/.git"
# A CLAUDE_CODE_SHELL that is a plain file without the execute bit, and one that is a folder: neither runs.
mkdir -p "$R/noexec" "$R/folder/zsh" && : >"$R/noexec/zsh" && chmod 644 "$R/noexec/zsh"
# A PATH folder with an executable bash, which the guard finds by name and never runs.
mkdir -p "$R/onpath" && printf '#!/bin/sh\nexit 1\n' >"$R/onpath/bash" && chmod 755 "$R/onpath/bash"

# The cases: [description, want (allow | the rule id a refusal is logged under), the hook input, a part of the reason
# (a string it holds or a RegExp it matches), extra environment].
# SUB — a subagent; IMPL — worfy:implementer; CODEX_IMPL — worfy-implementer on Codex.
cat >"$T/cases.mjs" <<'EOF'
const P = "pipe-exit-code"
const BASH_SHELL = { CLAUDE_GUARD_SHELL: "/bin/bash" }
const IMPL = { agent_id: "a1", agent_type: "worfy:implementer" }
const CODEX_IMPL = { agent_id: "a1", agent_type: "worfy-implementer", turn_id: "t1" }
const REVIEWER = { agent_id: "a2", agent_type: "worfy:reviewer" }
const SUB = { agent_id: "a3", agent_type: "general-purpose" }
const AGENT_MAIN = { agent_type: "worfy:implementer" } // the main thread of a Session started with --agent
const bash = (command, extra = {}) => ({ tool_name: "Bash", tool_input: { command }, ...extra })
// A Bash call with the fields of its tool_input: timeout, run_in_background.
const call = (command, input, extra = {}) => ({ tool_name: "Bash", tool_input: { command, ...input }, ...extra })
const BG = { run_in_background: true }
const LONG = { timeout: 600000 }
const W9 = "foreground-wait"
const CODEX_MAIN = { turn_id: "t1" }
const enter = (cwd, extra = {}) => ({ tool_name: "EnterWorktree", tool_input: { name: "x" }, cwd, ...extra })
export default ({ R, W, L }) => [
    // --- section 2: the exit code is kept -> allow
    ["saved exit code: > log; echo EXIT=$?; grep log | tail", "allow", bash('pnpm test > out.log 2>&1; echo "EXIT=$?"; grep -E "Tests " out.log | tail -5')],
    ["saved exit code: lint && typecheck > log; echo; tail | grep", "allow", bash('pnpm lint > o.log 2>&1 && pnpm typecheck >> o.log 2>&1; echo "EXIT=$?"; tail -n 40 o.log | grep error')],
    ["saved exit code: &> log; rc=$?; head", "allow", bash("vitest run x &> o.log; rc=$?; head o.log | cut -c1-80")],
    ["saved exit code: 2>&1 > log on the next line", "allow", bash('node tools/vitest-electron.mjs t.ts 2>&1 > o.log\necho "EXIT=$?"\ngrep FAIL o.log | head')],
    ["saved exit code: gh pr checks > file; grep file | head", "allow", bash('gh pr checks 12 > c.txt 2>&1; echo "EXIT=$?"; grep -v pass c.txt | head')],
    ["the check is the last stage of its pipe", "allow", bash("ls test/unit | wc -l; git diff --name-only | pnpm test")],
    ["a check after ||, no pipe", "allow", bash("pnpm test || echo failed")],
    ["a group piped with the check saved and $? read", "allow", bash('{ pnpm test > o.log 2>&1; echo "EXIT=$?"; } | tail -3')],
    ["a loop piped with the check saved and $? read", "allow", bash('for f in a b; do vitest run $f > $f.log 2>&1; echo "$f EXIT=$?"; done | tail -4')],
    // a | inside quotes
    ['| in quotes: pgrep -fl "vitest|pnpm test"', "allow", bash('pgrep -fl "vitest|pnpm test"')],
    ["| in quotes: gh pr checks --jq '…|…'", "allow", bash("gh pr checks 5 --json name,bucket --jq '.[] | select(.bucket != \"pass\") | .name'")],
    ["| in quotes: a commit message that names a check", "allow", bash('git commit -q -m "run pnpm test | tail in the doc"')],
    ["| in a heredoc body", "allow", bash("cat > notes.md <<'MD'\npnpm test | tail\nMD\ngit add notes.md")],
    // a check word in a command that only reads
    ["read: grep", "allow", bash('grep -n "pnpm test" package.json | head')],
    ["read: rg", "allow", bash("rg -n vitest src | head -5")],
    ["read: git grep", "allow", bash("git -C sub grep -n eslint | head")],
    ["read: sed -n", "allow", bash("sed -n 1,40p tools/vitest-electron.mjs | grep argv")],
    ["read: cat", "allow", bash("cat vitest.config.ts | head -60")],
    ["read: ls", "allow", bash("ls node_modules/.bin/vitest node_modules/.bin/eslint | head")],
    ["read: ps", "allow", bash("ps aux | grep vitest | head -3")],
    ["read: pgrep", "allow", bash('pgrep -f "wt.*vitest" | head')],
    ["read: find without -exec", "allow", bash("find test -name '*vitest*' | head")],
    ["read: head", "allow", bash("head -40 tools/vitest-electron.mjs | grep -n run")],
    ["read: tail", "allow", bash("tail -5 vitest.log | grep FAIL")],
    ["read: grep behind xargs", "allow", bash("git ls-files | xargs grep -l vitest | head")],
    ["read: grep behind xargs, its pattern a check's name", "allow", bash("git ls-files | xargs grep vitest | head")],
    // both forms of the refusal's text
    ["form 1: set -o pipefail; check 2>&1 | tail; echo EXIT", "allow", bash('set -o pipefail; pnpm test 2>&1 | tail -n 40; echo "EXIT=$?"')],
    ["form 2: check > file 2>&1; echo EXIT; tail file", "allow", bash('pnpm test > out.log 2>&1; echo "EXIT=$?"; tail -n 40 out.log')],
    ["pipefail: set -euo pipefail", "allow", bash("set -euo pipefail; vitest run x | grep y")],
    ["pipefail: zsh setopt PIPE_FAIL", "allow", bash("setopt PIPE_FAIL; eslint . | tail")],
    ["pipefail: carried into a substitution", "allow", bash('set -o pipefail; out=$(pnpm test 2>&1 | tail -3); echo "$? $out"')],
    ["pipefail: a shell's own -o pipefail", "allow", bash("bash -o pipefail -c 'pnpm test | tail'")],
    // --- section 2: a real check in a pipe without pipefail -> deny
    ["pnpm test | tail", P, bash("pnpm test | tail")],
    ["vitest run x | grep", P, bash("vitest run x | grep y")],
    ["gh pr checks 1 | grep", P, bash("gh pr checks 1 | grep fail")],
    ["the code read after the pipe", P, bash('pnpm lint 2>&1 | tail -5; echo "EXIT=$?"')],
    ["output to a file, then a pipe", P, bash("pnpm test > o.log 2>&1 | tail")],
    ["after cd &&", P, bash("cd x && pnpm typecheck 2>&1 | head")],
    ["after a read command that pipes (the old guard let it pass)", P, bash("grep -n x f | head; pnpm test | tail")],
    ["|& pipes stderr too", P, bash("pnpm test |& tail")],
    ["tee keeps the output, not the code", P, bash("pnpm test 2>&1 | tee o.log")],
    ["timeout wrapper", P, bash("timeout 300 pnpm test | tail")],
    ["assignment and node script", P, bash("ELECTRON_RUN_AS_NODE=1 node tools/vitest-electron.mjs t.ts | tail")],
    ["pnpm exec eslint", P, bash("pnpm exec eslint . | head")],
    ["xargs before the check: the first stage only counts, as on main", "allow", bash("ls t | xargs vitest run | tail")],
    ["xargs before the check as the first stage", P, bash("xargs vitest run < list | tail")],
    ["find -exec runs the check", P, bash("find test -name '*.test.ts' -exec vitest run {} + | tail")],
    ["rg --pre runs a program", P, bash("rg --pre vitest x | head")],
    ["sed without -n is no read (its e flag runs the text)", P, bash("sed 's/x/pnpm test/e' f | head")],
    ["git grep -O runs a pager program", P, bash("git grep -O vitest | head")],
    ["second line", P, bash("pnpm lint\npnpm test | tail")],
    ["pipefail only after the pipe", P, bash("pnpm test | tail; set -o pipefail")],
    ["set +o pipefail is no pipefail", P, bash("set +o pipefail; pnpm test | tail")],
    ["a subshell piped", P, bash("(cd x; pnpm test) | tail")],
    ["a subshell piped, the check not its last command", P, bash("(pnpm test; echo done) | tail")],
    ["a group piped", P, bash("{ pnpm test; } | tail")],
    ["a group piped: output to a file, no $? read", P, bash("{ pnpm test > o.log 2>&1; } | tail")],
    ["a group piped: only stderr in a file", P, bash('{ pnpm test 2> err.log; echo "EXIT=$?"; } | tail')],
    ["a group piped: $? read, the output not in a file", P, bash('{ pnpm test; echo "EXIT=$?"; } | tail')],
    ["a group piped: $? read after &&", P, bash('{ pnpm test > o.log 2>&1 && echo "EXIT=$?"; } | tail')],
    ["a loop piped", P, bash("for f in a b; do vitest run $f; done | tail")],
    ["an if piped", P, bash("if true; then pnpm test; fi | tail")],
    ["inside a substitution", P, bash('out=$(pnpm test 2>&1 | tail -3); echo "$out"')],
    ["inside a quoted substitution", P, bash('echo "$(vitest run | grep x)"')],
    ["inside backquotes", P, bash("echo `pnpm lint | tail -1`")],
    ["a shell's -c script", P, bash("bash -c 'pnpm test | tail'")],
    ["a wrapped shell's -c script", P, bash("timeout 60 bash -c 'pnpm test | tail'")],
    ["zsh -lc script", P, bash('zsh -lc "gh pr checks 1 | grep x"')],
    ["eval", P, bash('eval "pnpm test | tail"')],
    ["pipefail of the line does not reach a new shell", P, bash("set -o pipefail; sh -c 'pnpm test | tail'")],
    // a failure inside the section: the rule it replaced decides
    ["failure: a check before the first | -> deny", P, bash("pnpm test | tail"), "", { CLAUDE_GUARD_PIPE_THROW: "1" }],
    ["failure: grep before the first | -> allow", "allow", bash("grep -n vitest f | head; pnpm test > o.log"), "", { CLAUDE_GUARD_PIPE_THROW: "1" }],
    ["failure: env with a name no shell takes, grep before the first | -> allow", "allow", bash("env A-B=x grep -n vitest f | head"), "", { CLAUDE_GUARD_PIPE_THROW: "1" }],
    ["failure: env by its path with an option, grep before the first | -> allow", "allow", bash("/usr/bin/env -u X A-B=x grep -n vitest f | head"), "", { CLAUDE_GUARD_PIPE_THROW: "1" }],
    ["env with a name no shell takes before grep -> allow","allow", bash("env A-B=x grep -n vitest f | head")],
    ["a word with = behind another wrapper is a program -> deny", P, bash("nohup A-B=x grep -n vitest f | head")],
    ["failure: the same command without it -> allow", "allow", bash('pgrep -fl "vitest|pnpm test" | head')],
    ["failure: the same command with it -> deny", P, bash('pgrep -fl "vitest|pnpm test" | head'), "", { CLAUDE_GUARD_PIPE_THROW: "1" }],
    ["failure: the gate before the first | -> deny", P, bash("node harness/hooks/gate.mjs fast | grep green"), "", { CLAUDE_GUARD_PIPE_THROW: "1" }],
    // --- round 2: a redirect after the `)` of a piped group
    ["a subshell with 2>&1 after it, piped", P, bash("(cd x && pnpm test) 2>&1 | tail -20")],
    ["a subshell with 2>&1 glued to it, piped", P, bash("(pnpm test)2>&1|tail")],
    ["a subshell of two checks with 2>&1, piped", P, bash("( pnpm lint; pnpm test ) 2>&1 | tail")],
    ["a group's >| is a redirect, not a pipe", "allow", bash('(pnpm test > o.log 2>&1; echo "EXIT=$?") >| all.log; tail all.log')],
    ["a subshell's >| right after its check is a redirect", "allow", bash('(pnpm test) >| all.log; echo "EXIT=$?"; tail all.log')],
    // a check is known by its command word
    ["text utility: echo", "allow", bash('echo "pnpm test" | tail')],
    ["text utility: printf", "allow", bash("printf '%s\\n' 'pnpm lint' | head")],
    ["text utility: awk", "allow", bash("awk '/vitest/' notes.md | head")],
    ["text utility: wc", "allow", bash("wc -l vitest.config.ts | tail -1")],
    ["text utility: sort | uniq", "allow", bash("sort eslint.log | uniq -c | head")],
    ["text utility: diff", "allow", bash("diff a/eslint.config.js b/eslint.config.js | head")],
    ["text utility: jq", "allow", bash("jq '.scripts.test' package.json | head")],
    ["read: git diff -- a check config", "allow", bash("git diff --stat -- vitest.config.ts | tail")],
    ["read: git show of a check config", "allow", bash("git show HEAD:vitest.config.ts | head")],
    ["read: git log --grep with a check", "allow", bash('git log --grep="pnpm test" | head')],
    ["read: gh issue list --search with a check", "allow", bash('gh issue list --search "pnpm test flaky" | head')],
    ["node -p whose code names no check", "allow", bash('node -p "process.versions.node" | head')],
    ["node -p whose code names a check word, as before this section", P, bash("node -p \"require('./package.json').devDependencies.vitest\" | head")],
    ["a shell -c that runs a check, piped", P, bash('bash -c "pnpm test" | tail')],
    ["a shell -c that runs a shell test, piped", P, bash("sh -c ./x.test.sh 2>&1 | tail")],
    ["a shell -c whose check fails past &&, piped", P, bash('zsh -c "pnpm lint && echo ok" | tail')],
    ["eval of a check, piped", P, bash("eval pnpm test | tail")],
    ["a shell -c with a check word is a check, file or not", P, bash('bash -c "pnpm test > o.log 2>&1; echo EXIT=\\$?" | tail')],
    ["a subshell's code read by ${pipestatus[1]}", "allow", bash('(pnpm test) 2>&1 | tail -n 40; echo "EXIT=${pipestatus[1]}"')],
    ["${pipestatus[1]} of a subshell whose check is not last", P, bash('(pnpm test; echo hi) | tail; echo "${pipestatus[1]}"')],
    ["--test anywhere after node is a check", P, bash("node x.mjs --test | tail")],
    ["node --import tsx --test", P, bash("node --import tsx --test x.ts | tail")],
    ["node --run of a check tool", P, bash("node --run vitest | tail")],
    ["bun test", P, bash("bun test | tail")],
    ["deno task test", P, bash("deno task test | tail")],
    ["a check tool with a longer name: vue-tsc", P, bash("vue-tsc --noEmit | tail")],
    ["a check tool with a longer name: pytest-3", P, bash("pytest-3 -q | tail")],
    ["pytest", P, bash("pytest -q | tail")],
    ["vue-tsc behind pnpm exec", P, bash("pnpm exec vue-tsc --noEmit | tail")],
    ["pytest-3 behind env -i", P, bash("env -i pytest-3 | tail")],
    ["after the first |: node -p naming vitest", "allow", bash("cat package.json | node -p \"JSON.parse(require('fs').readFileSync(0)).devDependencies.vitest\" | head")],
    ["after the first |: a node script with a check word", "allow", bash("git ls-files | node tools/count.mjs --tool eslint | head")],
    ["after the first |: git show-branch", "allow", bash("echo HEAD | git show-branch vitest-fix | head")],
    ["read: git ls-remote", "allow", bash("git ls-remote origin 'refs/heads/*vitest*' | head")],
    ["read: git show-branch as the first stage", "allow", bash("git show-branch vitest-fix main | head")],
    ["read: grep behind env -u", "allow", bash("env -u CI grep -rn vitest src | head")],
    ["env -i is no option with a value", P, bash("env -i test.test.sh | tail")],
    ["env with an option value before the check", P, bash("env -u CI pnpm test | tail")],
    ["xargs -I {} before the check, first stage", P, bash("xargs -I {} vitest run {} < list | tail")],
    ["sudo before the check", P, bash("sudo pnpm test | tail")],
    ["npx vitest", P, bash("npx vitest run | tail")],
    ["pnpm -C dir test", P, bash("pnpm -C sub test | tail")],
    ["npm run test:unit", P, bash("npm run test:unit | tail")],
    ["yarn test", P, bash("yarn test | tail")],
    ["pnpm build", P, bash("pnpm build | tail")],
    ["electron running vitest", P, bash("ELECTRON_RUN_AS_NODE=1 ./node_modules/.bin/electron ./node_modules/vitest/vitest.mjs run | tail")],
    // a program off the lists: a check word among its words, as before this section
    ["another runner: python -m pytest -q", P, bash("python -m pytest -q | tail")],
    ["another runner: python3 -m pytest tests 2>&1", P, bash("python3 -m pytest tests 2>&1 | tail -20")],
    ["another runner: uv run pytest", P, bash("uv run pytest | tail")],
    ["another runner: poetry run pytest", P, bash("poetry run pytest | tail")],
    ["another runner: pipenv run pytest", P, bash("pipenv run pytest | tail")],
    ["another runner: corepack pnpm test", P, bash("corepack pnpm test | tail")],
    ["another runner: cross-env CI=1 vitest run", P, bash("cross-env CI=1 vitest run | tail")],
    ["another runner: dotenv -- pnpm test", P, bash("dotenv -- pnpm test | tail")],
    ["another runner: direnv exec . pnpm test", P, bash("direnv exec . pnpm test | tail")],
    ["another runner: mise exec -- pnpm test", P, bash("mise exec -- pnpm test | tail")],
    ["another runner: op run -- pnpm lint", P, bash("op run -- pnpm lint | tail")],
    ["another runner: nix develop -c pnpm test", P, bash("nix develop -c pnpm test | tail")],
    ["another runner: docker compose run app pnpm test", P, bash("docker compose run app pnpm test | tail")],
    ["another runner: ssh host pnpm test", P, bash("ssh host pnpm test | tail")],
    ["another runner, the check after env", P, bash("env CI=1 python -m pytest | tail")],
    // node, a shell and git: their own rules, then the check word
    ["node --eval= that runs a check", P, bash("node --eval=\"require('child_process').execSync('pnpm test')\" | tail")],
    ["node --run of a check script", P, bash("node --run test | tail")],
    ["node --run= of a check script", P, bash("node --run=lint | tail")],
    ["node --run of another script", "allow", bash("node --run dev | head")],
    ["env -i before the check", P, bash("env -i pnpm test | tail")],
    ["node -e that runs a check", P, bash("node -e \"require('child_process').execSync('pnpm test',{stdio:'inherit'})\" | tail")],
    ["node script that runs a check named in its arguments", P, bash("node tools/run.mjs vitest run | tail")],
    ["deno running vitest from npm", P, bash("deno run -A npm:vitest run | tail")],
    ["a shell script that runs a check named in its arguments", P, bash("bash tools/ci.sh pnpm test | tail")],
    ["git bisect run of a check", P, bash("git bisect run pnpm test | tail")],
    ["git rebase --exec of a check", P, bash('git rebase -x "pnpm lint" origin/main | tail')],
    ["git submodule foreach of a check", P, bash("git submodule foreach pnpm test | tail")],
    ["read: git status of a check config", "allow", bash("git status --short -- vitest.config.ts | head")],
    ["a wrapper option with a value before the check", P, bash("timeout -s KILL 300 pnpm test | tail")],
    ["read: grep behind xargs -I {}", "allow", bash("git ls-files | xargs -I {} grep -l vitest {} | head")],
    ["a reading program off the text list: ls", "allow", bash("ls node_modules/.bin/vitest | head")],
    ["a reading program off the text list: which", "allow", bash("which vitest eslint | head")],
    ["a reading program off the text list: pgrep", "allow", bash("pgrep -fl vitest | head")],
    ["a text utility of the old list: column", "allow", bash("column -t vitest.log | head")],
    // the gate, a shell test, node --test
    ["the gate script", P, bash("node harness/hooks/gate.mjs fast | grep green")],
    ["the gate launcher by sh", P, bash("sh harness/hooks/gate.sh fast | tail")],
    ["the gate launcher run by itself", P, bash("./harness/hooks/gate.sh fast | tail")],
    ["a shell test by bash", P, bash("bash x.test.sh 2>&1 | tail")],
    ["a shell test run by itself", P, bash("./harness/bin/tests/x.test.sh | tail")],
    ["node --test", P, bash("node --test x.test.mjs | tail")],
    ["esac piped", P, bash("case $x in a) pnpm test;; esac | tail")],
    // pipefail by nesting, and turned off
    ["pipefail set in a subshell does not reach after it", P, bash("(set -o pipefail); pnpm test | tail")],
    ["pipefail set in a subshell does not reach the next subshell", P, bash("(set -o pipefail); (pnpm test | tail)")],
    ["pipefail set in an if branch reaches after it", "allow", bash('if [ -n "$ZSH_VERSION" ]; then setopt pipefail; else set -o pipefail; fi; pnpm test | tail')],
    ["pipefail set in a group reaches after it", "allow", bash("{ set -o pipefail; }; pnpm test | tail")],
    ["pipefail set in a loop body reaches after it", "allow", bash("for s in 1; do set -o pipefail; done; vitest run | tail")],
    ["pipefail set in $( ) does not reach after it", P, bash('x="$(set -o pipefail)"; pnpm test | tail')],
    ["a check in <( ) of a piped stage writes into the pipe", P, bash("cat <(pnpm test) | tail")],
    ["a check in $( ) of a piped stage", P, bash('echo "$(vitest run)" | head')],
    ["a check in <( ) behind < of a piped stage", P, bash("tee out.log < <(pnpm test) | tail")],
    ["no check in $( ) of a piped stage", "allow", bash('echo "$(git rev-parse HEAD)" | tail')],
    ["a quoted script given to ssh", P, bash("ssh pc 'cd repo && pnpm test 2>&1 | tail -40'")],
    ["a quoted script given to ssh with its own pipefail", "allow", bash("ssh pc 'set -o pipefail; pnpm test | tail'")],
    ["pipefail of the line does not reach ssh's script", P, bash("set -o pipefail; ssh pc 'pnpm test | tail'")],
    ["a check in $( ) that writes to a file", "allow", bash('echo "$(pnpm test > o.log 2>&1; echo $?)" | tail')],
    ["a pipe inside <( ) behind <", P, bash("wc -l < <(pnpm test | tail)")],
    ["bash -c -- with its own pipefail", "allow", bash("bash -o pipefail -c -- 'pnpm test | tail'")],
    ["a check's -t pattern with a | is no script", "allow", bash("node tools/vitest-electron.mjs run -t 'a|b' > o.log 2>&1; echo \"EXIT=$?\"; tail o.log")],
    ["gh -R before pr checks", P, bash("gh -R o/r pr checks 12 | tail")],
    ["a wrapper option value named like a text utility", P, bash("env -u grep pnpm test | tail")],
    ["a pipe inside <( ) is judged", P, bash("diff <(pnpm test | sort) b.txt")],
    ["<( inside quotes is text", "allow", bash("grep -n '<(pnpm test | sort' notes.md | head")],
    ["set +o pipefail turns it off", P, bash("set -o pipefail; set +o pipefail; pnpm test | tail")],
    ["unsetopt pipefail turns it off", P, bash("setopt pipefail; unsetopt pipefail; vitest run | tail")],
    ["setopt no_pipe_fail turns it off", P, bash("setopt pipefail; setopt no_pipe_fail; vitest run | tail")],
    ["pipefail inside the same subshell", "allow", bash("(set -o pipefail; pnpm test | tail)")],
    ["pipefail reaches a subshell after it", "allow", bash("set -o pipefail; (pnpm test | tail)")],
    ["pipefail reaches a group after it", "allow", bash("set -o pipefail; { pnpm test | tail; }")],
    // the first stage's code read right after the pipeline
    ["zsh ${pipestatus[1]} after the pipeline", "allow", bash('pnpm test 2>&1 | tail -n 40; echo "EXIT=${pipestatus[1]}"')],
    ["${pipestatus[1]} after a # inside double quotes", "allow", bash('pnpm test 2>&1 | tail; echo "rc # ${pipestatus[1]}"')],
    // only the spelling of the shell that runs the call: the other one is empty there (CLAUDE_GUARD_SHELL names the shell;
    // the cases run in zsh, as the Bash tool on a Mac does, unless they name another)
    ["bash ${PIPESTATUS[0]} after the pipeline", "allow", bash('pnpm test 2>&1 | tail\necho "EXIT=${PIPESTATUS[0]}"'), null, BASH_SHELL],
    ["${PIPESTATUS[0]} in zsh is empty", P, bash('pnpm lint 2>&1 | tail -40; echo "EXIT=${PIPESTATUS[0]}"'), 'This call runs in zsh: the code of the first stage is "${pipestatus[1]}"'],
    ["${pipestatus[1]} in bash is empty", P, bash('pnpm lint 2>&1 | tail -40; echo "EXIT=${pipestatus[1]}"'), 'This call runs in bash: the code of the first stage is "${PIPESTATUS[0]}"', BASH_SHELL],
    ["Git Bash on Windows reads ${PIPESTATUS[0]}", "allow", bash('pnpm test 2>&1 | tail; echo "EXIT=${PIPESTATUS[0]}"'), null, { CLAUDE_GUARD_SHELL: "C:\\Program Files\\Git\\bin\\bash.exe" }],
    ["Git Bash on Windows does not read ${pipestatus[1]}", P, bash('pnpm test 2>&1 | tail; echo "EXIT=${pipestatus[1]}"'), null, { CLAUDE_GUARD_SHELL: "C:\\Program Files\\Git\\bin\\bash.exe" }],
    ["an unknown shell reads neither spelling: ${pipestatus[1]}", P, bash('pnpm test 2>&1 | tail; echo "EXIT=${pipestatus[1]}"'), "neither zsh nor bash", { CLAUDE_GUARD_SHELL: "/usr/bin/fish" }],
    ["an unknown shell reads neither spelling: ${PIPESTATUS[0]}", P, bash('pnpm test 2>&1 | tail; echo "EXIT=${PIPESTATUS[0]}"'), "neither zsh nor bash", { CLAUDE_GUARD_SHELL: "/bin/sh" }],
    ["an unknown shell still takes $? of a check written to a file", "allow", bash('pnpm test > o.log 2>&1; echo "EXIT=$?"; tail o.log'), null, { CLAUDE_GUARD_SHELL: "/bin/sh" }],
    // with no CLAUDE_GUARD_SHELL: CLAUDE_CODE_SHELL, else SHELL, names the shell (bash on Windows in any case)
    ["SHELL=/bin/bash reads ${PIPESTATUS[0]}", "allow", bash('pnpm test 2>&1 | tail; echo "EXIT=${PIPESTATUS[0]}"'), null, { CLAUDE_GUARD_SHELL: undefined, CLAUDE_CODE_SHELL: undefined, SHELL: "/bin/bash" }],
    ["SHELL=/bin/bash does not read ${pipestatus[1]}", P, bash('pnpm test 2>&1 | tail; echo "EXIT=${pipestatus[1]}"'), null, { CLAUDE_GUARD_SHELL: undefined, CLAUDE_CODE_SHELL: undefined, SHELL: "/bin/bash" }],
    // Windows runs Git Bash whatever SHELL says: this case decides differently on each platform, by design
    ["SHELL=/bin/zsh on Windows is still Git Bash", process.platform === "win32" ? "allow" : P, bash('pnpm test 2>&1 | tail; echo "EXIT=${PIPESTATUS[0]}"'), null, { CLAUDE_GUARD_SHELL: undefined, CLAUDE_CODE_SHELL: undefined, SHELL: "/bin/zsh" }],
    ["CLAUDE_CODE_SHELL, an executable file, comes before SHELL", "allow", bash('pnpm test 2>&1 | tail; echo "EXIT=${PIPESTATUS[0]}"'), null, { CLAUDE_GUARD_SHELL: undefined, CLAUDE_CODE_SHELL: "/bin/bash", SHELL: "/bin/zsh" }],
    // Claude Code runs SHELL when CLAUDE_CODE_SHELL names no executable file
    // a bare name counts when an executable file of that name is in a PATH folder (Claude Code runs `<name> --version`)
    ["CLAUDE_CODE_SHELL=bash, a bare name on PATH, comes before SHELL", "allow", bash('pnpm test 2>&1 | tail; echo "EXIT=${PIPESTATUS[0]}"'), null, { CLAUDE_GUARD_SHELL: undefined, CLAUDE_CODE_SHELL: "bash", SHELL: "/bin/zsh", PATH: `${R}/onpath:${process.env.PATH}` }],
    ["CLAUDE_CODE_SHELL=bash on PATH: the zsh spelling is empty", P, bash('pnpm test 2>&1 | tail; echo "EXIT=${pipestatus[1]}"'), null, { CLAUDE_GUARD_SHELL: undefined, CLAUDE_CODE_SHELL: "bash", SHELL: "/bin/zsh", PATH: `${R}/onpath:${process.env.PATH}` }],
    ["a bare CLAUDE_CODE_SHELL on no PATH folder: SHELL decides", "allow", bash('pnpm test 2>&1 | tail; echo "EXIT=${PIPESTATUS[0]}"'), null, { CLAUDE_GUARD_SHELL: undefined, CLAUDE_CODE_SHELL: "zsh", SHELL: "/bin/bash", PATH: `${R}/onpath` }],
    ["a bare CLAUDE_CODE_SHELL that is not executable on PATH: SHELL decides", "allow", bash('pnpm test 2>&1 | tail; echo "EXIT=${PIPESTATUS[0]}"'), null, { CLAUDE_GUARD_SHELL: undefined, CLAUDE_CODE_SHELL: "zsh", SHELL: "/bin/bash", PATH: `${R}/noexec` }],
    ["CLAUDE_CODE_SHELL with neither bash nor zsh in its name: SHELL decides", "allow", bash('pnpm test 2>&1 | tail; echo "EXIT=${PIPESTATUS[0]}"'), null, { CLAUDE_GUARD_SHELL: undefined, CLAUDE_CODE_SHELL: "/bin/sh", SHELL: "/bin/bash" }],
    // zsh's `time` resets pipestatus (`time f | cat; echo ${pipestatus[1]}` prints 0); bash keeps PIPESTATUS
    ["zsh: ${pipestatus[1]} after time counts for nothing", P, bash('time pnpm test 2>&1 | tail -20; echo "EXIT=${pipestatus[1]}"')],
    ["zsh: ${pipestatus[1]} after time -p", P, bash('time -p pnpm test | tail; echo "EXIT=${pipestatus[1]}"')],
    ["zsh: ${pipestatus[1]} after time ( )", P, bash('time (pnpm test) 2>&1 | tail; echo "EXIT=${pipestatus[1]}"')],
    ["zsh: ${pipestatus[1]} after cd && time", P, bash('cd x && time pnpm test | tail; echo "EXIT=${pipestatus[1]}"')],
    ["zsh: ${pipestatus[1]} after time behind a wrapper", P, bash('nice time pnpm test | tail; echo "EXIT=${pipestatus[1]}"')],
    ["zsh: a group's ${pipestatus[1]} after time", P, bash('{ time pnpm test > o.log 2>&1; echo "EXIT=${pipestatus[1]}"; } | tail')],
    ["zsh: time with pipefail", "allow", bash('set -o pipefail; time pnpm test | tail; echo "EXIT=$?"')],
    ["zsh: a test file named after time", "allow", bash('vitest run time.test.ts 2>&1 | tail; echo "EXIT=${pipestatus[1]}"')],
    ["bash: ${PIPESTATUS[0]} after time counts", "allow", bash('time pnpm test 2>&1 | tail -20; echo "EXIT=${PIPESTATUS[0]}"'), null, BASH_SHELL],
    // the code read as the shell reads it: no `\$`, no single quotes, no `$?` the line's shell replaces first
    ["an escaped \\${pipestatus[1]} reads nothing", P, bash('pnpm test | tail; echo \\${pipestatus[1]}')],
    ["a group: $? in single quotes reads nothing", P, bash(`{ pnpm test > o.log 2>&1; echo 'EXIT=$?'; } | tail`)],
    ["a group: an escaped \\$? reads nothing", P, bash('{ pnpm test > o.log 2>&1; echo EXIT=\\$?; } | tail')],
    ["a double-quoted ssh script: $? is the line's own", P, bash('ssh pc "{ pnpm test > o.log 2>&1; echo EXIT=$?; } | tail"')],
    ["a single-quoted ssh script: $? is the script's", "allow", bash(`ssh pc '{ pnpm test > o.log 2>&1; echo EXIT=$?; } | tail'`)],
    // eval runs its words in the shell of the call: that shell's spelling counts
    ["eval in zsh reads ${pipestatus[1]}", "allow", bash(`eval 'pnpm lint | tail -5; echo "EXIT=\${pipestatus[1]}"'`)],
    ["eval in zsh: ${PIPESTATUS[0]} is empty", P, bash(`eval 'pnpm lint | tail -5; echo "EXIT=\${PIPESTATUS[0]}"'`), 'This call runs in zsh'],
    ["eval in bash reads ${PIPESTATUS[0]}", "allow", bash(`eval 'pnpm lint | tail -5; echo "EXIT=\${PIPESTATUS[0]}"'`), null, BASH_SHELL],
    ["eval in bash: ${pipestatus[1]} is empty", P, bash(`eval 'pnpm lint | tail -5; echo "EXIT=\${pipestatus[1]}"'`), 'This call runs in bash', BASH_SHELL],
    ["CLAUDE_CODE_SHELL that does not exist: SHELL decides (${PIPESTATUS[0]})", "allow", bash('pnpm test 2>&1 | tail; echo "EXIT=${PIPESTATUS[0]}"'), null, { CLAUDE_GUARD_SHELL: undefined, CLAUDE_CODE_SHELL: "/nonexistent/zsh", SHELL: "/bin/bash" }],
    ["CLAUDE_CODE_SHELL that does not exist: SHELL decides (${pipestatus[1]})", P, bash('pnpm test 2>&1 | tail; echo "EXIT=${pipestatus[1]}"'), null, { CLAUDE_GUARD_SHELL: undefined, CLAUDE_CODE_SHELL: "/nonexistent/zsh", SHELL: "/bin/bash" }],
    ["CLAUDE_CODE_SHELL that is not executable: SHELL decides", P, bash('pnpm test 2>&1 | tail; echo "EXIT=${pipestatus[1]}"'), null, { CLAUDE_GUARD_SHELL: undefined, CLAUDE_CODE_SHELL: `${R}/noexec/zsh`, SHELL: "/bin/bash" }],
    ["CLAUDE_CODE_SHELL that is a folder: SHELL decides", P, bash('pnpm test 2>&1 | tail; echo "EXIT=${pipestatus[1]}"'), null, { CLAUDE_GUARD_SHELL: undefined, CLAUDE_CODE_SHELL: `${R}/folder/zsh`, SHELL: "/bin/bash" }],
    // a script for a new shell trusts no pipestatus spelling, whatever the shell of the call: its own shell is not known
    ...["zsh", "bash"].flatMap((callShell) =>
        ["bash -c", "zsh -c", "sh -c", "timeout 600 bash -c", "ssh pc"].flatMap((runner) =>
            ['${PIPESTATUS[0]}', '${pipestatus[1]}'].map((code) => [
                `in ${callShell}, ${runner} reading ${code}`,
                P,
                bash(`${runner} 'pnpm lint | tail -5; echo "EXIT=${code}"'`),
                "a script for a new shell",
                { CLAUDE_GUARD_SHELL: callShell },
            ])
        )
    ),
    ["a new shell's script with its own pipefail", "allow", bash(`bash -c 'set -o pipefail; pnpm lint | tail -5; echo "EXIT=$?"'`), null, BASH_SHELL],
    ["a new shell's script with the file form", "allow", bash(`ssh pc 'pnpm lint > o.log 2>&1; echo "EXIT=$?"; tail o.log'`)],
    ["a group in a new shell's script: $? after the file form", "allow", bash(`bash -c '{ pnpm test > o.log 2>&1; echo "EXIT=$?"; } | tail'`)],
    ["a group in a new shell's script: no pipestatus spelling", P, bash(`bash -c '{ pnpm test > o.log 2>&1; echo "EXIT=\${PIPESTATUS[0]}"; } | tail'`), null, BASH_SHELL],
    // a substitution runs in the shell of the call: its spelling counts there
    ["a substitution reads the call's spelling", "allow", bash('echo "$(pnpm test | tail; echo ${pipestatus[1]})"')],
    ["a substitution in a new shell's script reads no spelling", P, bash(`bash -c 'echo "$(pnpm test | tail; echo \${PIPESTATUS[0]})"'`), null, BASH_SHELL],
    // the group rule: `$?`, or the code in the shell's own spelling, after a check written to a file
    ["a group: ${PIPESTATUS[0]} after a check written to a file, in bash", "allow", bash('{ pnpm test > o.log 2>&1; echo "EXIT=${PIPESTATUS[0]}"; } | tail'), null, BASH_SHELL],
    ["a group: ${PIPESTATUS[0]} after a check written to a file, in zsh", P, bash('{ pnpm test > o.log 2>&1; echo "EXIT=${PIPESTATUS[0]}"; } | tail')],
    ["a group: ${pipestatus[1]} after a check written to a file, in zsh", "allow", bash('{ pnpm test > o.log 2>&1; echo "EXIT=${pipestatus[1]}"; } | tail')],
    ["${pipestatus[1]} in a comment", P, bash('pnpm test | tail; echo done # ${pipestatus[1]}')],
    ["${pipestatus[1]} in single quotes", P, bash("pnpm test | tail; echo 'EXIT=${pipestatus[1]}'")],
    ["pipestatus of another stage", P, bash('pnpm test | tail; echo "${pipestatus[2]}"')],
    ["pipestatus after &&", P, bash('pnpm test | tail && echo "${pipestatus[1]}"')],
    ["pipestatus of a pipeline whose check is the first stage of a later line", P, bash('cat x | head; pnpm test | tail; echo "${pipestatus[2]}"')],
    // a Monitor command is a watch, not a check run: the pipe rule does not judge it
    ["Monitor: a pipe is not judged", "allow", { tool_name: "Monitor", tool_input: { command: "pnpm test | tail", description: "x" } }],
    ["Monitor: the main Session watches CI through a pipe", "allow", { tool_name: "Monitor", tool_input: { command: "until gh pr checks 5 --json state --jq '.[].state' | grep -qv PENDING; do sleep 30; done" } }],
    // value options are each wrapper's own: caffeinate takes a value only after -t and -w
    ["caffeinate -d before the check", P, bash("caffeinate -d pnpm test 2>&1 | tail")],
    ["caffeinate -s before the check", P, bash("caffeinate -s pnpm test | tail")],
    ["caffeinate -u before the check", P, bash("caffeinate -u pnpm test | tail")],
    ["read: grep behind caffeinate -t 60", "allow", bash("caffeinate -t 60 grep -rn vitest src | head")],
    ["read: grep behind nice -n 5", "allow", bash("nice -n 5 grep -rn vitest src | head")],
    ["read: grep behind timeout -s KILL 60", "allow", bash("timeout -s KILL 60 grep -rn vitest src | head")],
    ["nohup takes no option value", P, bash("nohup -d pnpm test | tail")],
    // fd -x and gh codespace ssh, gh extension exec run commands
    ["fd -x runs a check", P, bash("fd -e ts -x vitest run {} | tail")],
    ["fd --exec-batch runs a check", P, bash("fd -e ts --exec-batch vitest run | tail")],
    ["read: fd with a check word", "allow", bash("fd vitest src | head")],
    ["gh codespace ssh runs a check", P, bash("gh codespace ssh -- pnpm test | tail")],
    ["gh cs ssh runs a check", P, bash("gh cs ssh -c x -- pnpm test | tail")],
    ["gh extension exec runs a check", P, bash("gh extension exec tool pnpm test | tail")],
    ["read: gh issue list with a check word", "allow", bash("gh issue list --search vitest | head")],
    // --- section 7: EnterWorktree
    ["EnterWorktree: a subagent in its worktree", "enter-worktree", enter(W, SUB), `You were launched in your own worktree ${W}`],
    ["EnterWorktree: a subagent below its worktree", "enter-worktree", enter(`${W}/src`, IMPL), `own worktree ${W} (isolation "worktree"); work there`],
    ["EnterWorktree: a subagent at the repository root", "enter-worktree", enter(R, IMPL), 'A subagent at the repository root cannot enter a worktree'],
    ["EnterWorktree: the main Session at the root", "allow", enter(R)],
    ["EnterWorktree: the main Session in a worktree", "allow", enter(W)],
    ["EnterWorktree: --agent main thread (agent_type, no agent_id)", "allow", enter(R, AGENT_MAIN)],
    ["EnterWorktree: a subagent elsewhere", "allow", enter(`${R}/../elsewhere`, SUB)],
    ["EnterWorktree: a subagent in a linked worktree outside .claude/worktrees", "allow", enter(L, SUB)],
    ["EnterWorktree: a subagent in a worktree, Windows separators", "enter-worktree", enter("C:\\r\\.claude\\worktrees\\ds-01\\src", SUB), "own worktree C:\\r\\.claude\\worktrees\\ds-01"],
    // --- section 8: an implementer polls CI
    ["implementer: until over gh pr checks", "ci-poll-implementer", bash("until gh pr checks 5 --required > /dev/null 2>&1; do sleep 30; done", IMPL), "The orchestrator waits for CI (skill epic-wave). Finish at the open PR and report"],
    ["implementer: the one look offered is gh pr view only", "ci-poll-implementer", bash("gh run watch 12", IMPL), /One look stays allowed: a single `gh pr view --json mergeStateStatus`\.$/],
    ["implementer: while over gh run view", "ci-poll-implementer", bash("while true; do gh run view 12 --json status; sleep 60; done", IMPL)],
    ["implementer: for over gh pr view", "ci-poll-implementer", bash("for i in $(seq 1 20); do gh pr view 5 --json mergeStateStatus; sleep 30; done", IMPL)],
    ["implementer: the poll in a substitution of the condition", "ci-poll-implementer", bash("n=0; until s=$(gh pr checks 9 --json name,bucket --jq '.[].bucket'); [ -n \"$s\" ]; do sleep 30; done", IMPL)],
    ["implementer: a loop in a shell's -c script", "ci-poll-implementer", bash("bash -c 'while :; do gh pr checks 5; sleep 9; done'", IMPL)],
    ["implementer: zsh repeat", "ci-poll-implementer", bash("repeat 10 { gh pr checks 5; sleep 30 }", IMPL)],
    ["implementer: gh run watch", "ci-poll-implementer", bash("gh run watch 12 --exit-status", IMPL)],
    ["implementer: gh pr checks --watch", "ci-poll-implementer", bash("gh pr checks 5 --watch", IMPL)],
    ["implementer: watch gh", "ci-poll-implementer", bash("watch -n 30 gh pr checks 5", IMPL)],
    ["implementer: watch gh run list", "ci-poll-implementer", bash("watch -n 30 gh run list -b x", IMPL)],
    ["implementer on Codex: gh run watch", "ci-poll-implementer", bash("gh run watch 12", CODEX_IMPL)],
    ["implementer: one gh pr view --json mergeStateStatus", "allow", bash("gh pr view 5 --json mergeStateStatus", IMPL)],
    ["implementer: one gh pr checks", "allow", bash("gh pr checks 5 > c.txt 2>&1; echo EXIT=$?", IMPL)],
    ["implementer: a loop closed before gh pr view", "allow", bash("for f in a b; do echo $f; done; gh pr view 5 --json state", IMPL)],
    ["implementer: a loop keyword as a plain word opens no loop", "allow", bash("echo waiting for review; gh pr view 5 --json state", IMPL)],
    ["implementer: a loop keyword in quotes opens no loop", "allow", bash('echo "; until"; gh pr view 5 --json state', IMPL)],
    ["implementer: the words in quotes", "allow", bash('echo "while true; do gh pr checks 1; done"; grep -n "gh run watch" notes.md', IMPL)],
    ["main Session: the loop", "allow", bash("while true; do gh pr checks 5; sleep 30; done")],
    ["main Session: gh run watch is section 9's, not section 8's", W9, bash("gh run watch 12")],
    ["reviewer: the loop", "allow", bash("until gh pr checks 5 > /dev/null; do sleep 30; done", REVIEWER)],
    ["--agent main thread: gh run watch is section 9's", W9, bash("gh run watch 12", AGENT_MAIN)],
    ["implementer: ! until", "ci-poll-implementer", bash("! until gh pr checks 5 > /dev/null; do sleep 9; done", IMPL)],
    ["implementer: gh -R before run watch", "ci-poll-implementer", bash("gh -R o/r run watch 12", IMPL)],
    ["implementer: gh --repo before pr checks --watch", "ci-poll-implementer", bash("gh --repo o/r pr checks 5 --watch", IMPL)],
    ["implementer: until over gh -R … pr checks", "ci-poll-implementer", bash("until gh -R a/b pr checks 5 > /dev/null; do sleep 9; done", IMPL)],
    ["implementer: --watch=true", "ci-poll-implementer", bash("gh pr checks 5 --watch=true", IMPL)],
    ["implementer: a loop over gh run list", "ci-poll-implementer", bash("while true; do gh run list -b x --limit 1; sleep 30; done", IMPL)],
    ["implementer: a loop after then", "ci-poll-implementer", bash("if true; then while true; do gh pr view 5; sleep 9; done; fi", IMPL)],
    ["implementer: a loop after do", "ci-poll-implementer", bash("for a in 1; do until gh pr checks 5 > /dev/null; do sleep 9; done; done", IMPL)],
    ["implementer: a loop after {", "ci-poll-implementer", bash("{ while :; do gh run view 1; sleep 9; done; }", IMPL)],
    ["implementer: timeout 3000 gh run watch", "ci-poll-implementer", bash("timeout 3000 gh run watch 12", IMPL)],
    // the CI-poll rule runs before the pipe rule: a polling loop with a pipe is refused under its own id
    ["implementer: an until loop over gh pr checks with a pipe", "ci-poll-implementer", bash("until gh pr checks 5 --json state --jq '.[].state' | grep -qv PENDING; do sleep 30; done", IMPL)],
    ["main Session: the same loop meets the pipe rule", P, bash("until gh pr checks 5 --json state --jq '.[].state' | grep -qv PENDING; do sleep 30; done")],
    ["implementer: Monitor over gh pr checks", "ci-poll-implementer", { tool_name: "Monitor", tool_input: { command: "while true; do gh pr checks 5; sleep 30; done" }, ...IMPL }],
    ["implementer: one gh run list", "allow", bash("gh run list --limit 1 > runs.txt", IMPL)],
    // a `#` that opens no comment hides nothing after it, and a quote in a comment opens no string: main refuses each of
    // these but the last four (an apostrophe before a loop)
    ["implementer: a # in quotes inside a quoted substitution", "ci-poll-implementer", bash('git commit -m "$(echo "fix #12")"; gh run watch 12', IMPL)],
    ["implementer: the same inside a loop", "ci-poll-implementer", bash('while true; do x="$(echo "a # b")"; gh pr checks 5; sleep 1; done', IMPL)],
    ["implementer: a # in $'…' after an escaped quote", "ci-poll-implementer", bash("echo $'it\\'s # x'; gh run watch 12", IMPL)],
    ["implementer: a # in backquotes", "ci-poll-implementer", bash("x=`echo a #b`; gh run watch 5", IMPL)],
    ["implementer: a # after an escaped space", "ci-poll-implementer", bash("echo a\\ #b; gh run watch 5", IMPL)],
    ["implementer: a # in a quoted substitution before a loop", "ci-poll-implementer", bash('n="$(git log --grep "fix #12")"; while true; do gh pr checks 5; sleep 5; done', IMPL)],
    ["implementer: a # in double quotes", "ci-poll-implementer", bash('git commit -m "fix #12"; gh run watch 12', IMPL)],
    ["implementer: a # in single quotes", "ci-poll-implementer", bash("git commit -m 'fix #12'; gh run watch 12", IMPL)],
    ["implementer: a # in double quotes before a loop", "ci-poll-implementer", bash('echo "a # b"; until gh pr checks 5 > c.txt; do sleep 9; done', IMPL)],
    ["implementer: an escaped quote before a #", "ci-poll-implementer", bash("echo it\\'s a#b; gh run watch 12", IMPL)],
    ["implementer: a loop in a comment, as main reads it", "ci-poll-implementer", bash("echo a # ; while true; do\ngh pr checks 5", IMPL)],
    ["implementer: a script in a word with a |, as main reads it", "ci-poll-implementer", bash("ssh h 'cat a | gh run watch 5'", IMPL)],
    ["implementer: backquotes in single quotes, as main reads them", "ci-poll-implementer", bash("git commit -m 'docs: `gh run watch` waits'", IMPL)],
    ["implementer: an apostrophe in a comment before a loop", "ci-poll-implementer", bash("echo a # it's\nuntil gh pr checks 5 > c.txt; do sleep 9; done", IMPL)],
    ["implementer: the same after a ;", "ci-poll-implementer", bash("echo a;# it's\nuntil gh pr checks 5 > c.txt; do sleep 9; done", IMPL)],
    ["implementer: an apostrophe in a quoted substitution before a loop", "ci-poll-implementer", bash('x="$(echo "it\'s")"; until gh pr checks 5 > c.txt; do sleep 9; done', IMPL)],
    ["implementer: an escaped quote in $'…' before a loop", "ci-poll-implementer", bash("echo $'it\\'s'; until gh pr checks 5 > c.txt; do sleep 9; done", IMPL)],
    ["main Session: Monitor over gh pr checks", "allow", { tool_name: "Monitor", tool_input: { command: "while true; do gh pr checks 5 > c.txt; sleep 30; done" } }],
    // --- section 9: a wait in the foreground holds the turn of the main Session
    ["wait: the refusal names the fix", W9, call("gh run watch 12 --exit-status", LONG), "run the same command with run_in_background: true and end the turn"],
    ["wait: the refusal says what is waited for", W9, call("gh pr checks 5 --watch", LONG), "gh pr checks --watch"],
    ["wait: the CI wait block of the skills", W9, call('sha=$(gh pr view 5 --json headRefOid --jq .headRefOid)\nid=1\nif [ -z "$id" ]; then echo "NO RUN"; else\n  gh run watch "$id" --exit-status --compact --interval 60; echo "EXIT=$?"; fi', LONG)],
    ["wait: gh run watch with a pipe and no pipefail, under its own id", W9, bash("gh run watch 12 | tail -n 5")],
    ["wait: gh -R before run watch", W9, bash("gh -R o/r run watch 12")],
    ["wait: gh pr checks --watch --fail-fast", W9, bash('gh pr checks 5 --watch --fail-fast; echo "EXIT=$?"')],
    ["wait: gh pr checks --watch=true", W9, bash("gh pr checks 5 --watch=true")],
    ["wait: watch gh pr checks", W9, bash("watch -n 30 gh pr checks 5")],
    ["wait: watch gh api", W9, bash("watch -n 30 'gh api repos/o/r/actions/runs'")],
    ["wait: timeout before gh run watch", W9, bash("timeout 3000 gh run watch 12")],
    ["wait: land --watch", W9, bash('"${CLAUDE_PLUGIN_ROOT}/bin/land" state.json --watch; echo "EXIT=$?"')],
    ["wait: land --docs-flush --watch by its path", W9, bash('/opt/harness/bin/land --docs-flush -C /r --watch > land.log 2>&1; echo "EXIT=$?"')],
    ["wait: node bin/land --watch", W9, bash("node /opt/harness/bin/land state.json --watch")],
    ["wait: env before land --watch", W9, bash("env A=1 /opt/harness/bin/land state.json --watch")],
    ["wait: land.cmd on Windows", W9, bash("'C:\\h\\bin\\land.cmd' state.json --watch")],
    ["wait: land --watch in a shell's -c script", W9, bash("bash -c '/opt/harness/bin/land state.json --watch'")],
    ["wait: until with a sleep, timeout 600000", W9, call('until mkdir "$L" 2>/dev/null; do sleep 30; done; echo LOCKED', LONG), "a loop with sleep"],
    ["wait: while with a sleep, timeout 600000", W9, call("while true; do gh pr checks 5 > c.txt; sleep 30; done", LONG)],
    ["wait: for with a sleep, timeout 600000", W9, call("for i in 1 2 3; do gh pr view 5 --json state; sleep 60; done", LONG)],
    ["wait: a sleep in the loop's condition", W9, call("while sleep 30; do gh pr checks 5 > c.txt && break; done", LONG)],
    ["wait: a sleep in a script inside the loop", W9, call("while true; do bash -c 'sleep 30'; done", LONG)],
    ["wait: a loop with a sleep in a shell's -c script", W9, call("bash -c 'until test -e f; do sleep 5; done'", LONG)],
    ["wait: a sleep in a nested loop", W9, call("for a in 1 2; do until test -e $a; do sleep 5; done; done", LONG)],
    ["wait: an apostrophe in a comment opens no string", W9, call("L=x   # the repository's path\nuntil mkdir $L; do\n  sleep 30\ndone", LONG)],
    ["wait: a loop in a comment", "allow", call("echo a # while true; do\nsleep 60 # done", LONG)],
    ["wait: a # inside a word opens no comment", W9, call("echo a#b; until test -e f; do sleep 5; done", LONG)],
    ["wait: an apostrophe in a comment after a ;", W9, call("a;# it's\nuntil test -e f; do sleep 5; done", LONG)],
    ["wait: an escaped quote before a #", W9, call("echo \\' # it's\nuntil test -e f; do sleep 5; done", LONG)],
    ["wait: an escaped space before a #", W9, call("echo a\\ #b; until test -e f; do sleep 5; done", LONG)],
    ["wait: a # in double quotes", W9, bash('git commit -m "fix #12"; gh run watch 12')],
    ["wait: a # in single quotes", W9, bash("git commit -m 'fix #12'; gh run watch 12")],
    ["wait: a # in double quotes before a loop", W9, call('echo "a # b"; until test -e f; do sleep 5; done', LONG)],
    ["wait: a # in single quotes before a loop", W9, call("echo 'a # b'; until test -e f; do sleep 5; done", LONG)],
    ["wait: a # in a quoted substitution", W9, bash('git commit -m "$(echo "fix #12")"; gh run watch 12')],
    ["wait: a # in a quoted substitution before a loop", W9, call('n="$(git log --grep "fix #12")"; until test -e f; do sleep 5; done', LONG)],
    ["wait: an apostrophe in a quoted substitution before a loop", W9, call('x="$(echo "it\'s")"; until test -e f; do sleep 5; done', LONG)],
    ["wait: an apostrophe in an unquoted substitution before a loop", W9, call('x=$(echo "it\'s"); until test -e f; do sleep 5; done', LONG)],
    ["wait: an apostrophe in backquotes before a loop", W9, call("x=`echo it\\'s #b`; until test -e f; do sleep 5; done", LONG)],
    ["wait: an escaped quote in $'…' before a loop", W9, call("echo $'it\\'s # x'; until test -e f; do sleep 5; done", LONG)],
    ["wait: a loop keyword after an escaped ;", "allow", call("echo \\; while; sleep 60", LONG)],
    ["wait: a loop on the line after an escaped newline", W9, call("true && \\\nuntil test -e f; do sleep 5; done", LONG)],
    ["wait: a sleep in a substitution before a loop that runs none", "allow", call("x=$(sleep 5); until test -e f; do echo a; done", LONG)],
    ["wait: a loop in a comment after a ;", "allow", call("echo a # ; while true; do\nsleep 60", LONG)],
    ["wait: a loop keyword in single quotes", "allow", call("echo '; while true; do'; sleep 60", LONG)],
    ["wait: a loop keyword in double quotes", "allow", call('echo "; while true; do"; sleep 60', LONG)],
    ["wait: zsh's repeat in backquotes", "allow", call("x=`true; repeat 2 echo a`; sleep 60", LONG)],
    ["wait: zsh's repeat in a substitution", "allow", call("x=$(true; repeat 2 echo a); sleep 60", LONG)],
    ["wait: a loop keyword after a quoted word", "allow", call("echo a; ''while true; sleep 60", LONG)],
    ["wait: a loop keyword in a quoted word of $'…'", "allow", call("echo $'\\'; while true; do'; sleep 60", LONG)],
    // a substitution runs outside single quotes, unescaped; everything else in a quoted word is text
    ["wait: a true substitution", W9, bash("x=$(gh run watch 12)")],
    ["wait: a true substitution in double quotes", W9, bash('echo "end: $(gh run watch 12 --exit-status)"')],
    ["wait: true backquotes", W9, bash("x=`gh run watch 12`")],
    ["wait: true backquotes in double quotes", W9, bash('echo "end: `gh run watch 12`"')],
    ["wait: true backquotes in double quotes with a quoted word in them", W9, bash('echo "`gh run watch "$id"`"')],
    ["wait: a true substitution in a redirection's target", W9, bash('echo a > "$(gh run watch 12)"')],
    ["wait: a true substitution inside a substitution", W9, bash('echo "$(echo "$(gh run watch 12)")"')],
    ["wait: a loop in a true substitution in double quotes", W9, call('x="$(while true; do sleep 5; done)"', LONG)],
    ["wait: eval's words", W9, bash("eval 'gh run watch 12'")],
    ["wait: a substitution in a shell's -c script", W9, bash("bash -c 'x=$(gh run watch 12)'")],
    ["wait: a substitution in double quotes after an escaped backquote", W9, bash('echo "\\`a\\` $(gh run watch 12)"')],
    ["wait: backquotes in a single-quoted commit message", "allow", bash("git commit -m 'docs: `gh run watch` goes to the background'")],
    ["wait: escaped backquotes in a double-quoted commit message", "allow", bash('git commit -m "docs: \\`gh run watch 1\\` goes to the background"')],
    ["wait: an escaped $( in double quotes", "allow", bash('git commit -m "docs: \\$(gh run watch 1) holds the turn"')],
    ["wait: a $( in single quotes", "allow", bash("git commit -m 'docs: $(gh run watch 1) holds the turn'")],
    ["wait: backquotes in $'…'", "allow", bash("git commit -m $'docs:\\n`gh run watch 1`'")],
    ["wait: backquotes in a comment's body", "allow", bash("gh pr comment 5 --body 'use `gh pr checks 5 --watch` here'")],
    ["wait: backquotes in a PR's body", "allow", bash("gh pr create --title t --body 'The wait `gh run watch` goes to the background.'")],
    ["wait: backquotes in a ticket's waits", "allow", bash("/opt/harness/bin/ticket block e 01 --waits 'waits `gh run watch`'")],
    ["wait: backquotes in a pattern", "allow", bash("grep -n '`gh run watch`' notes.md")],
    ["wait: backquotes in echo's text", "allow", bash("echo '`land s --watch`'")],
    ["wait: a | in a word of data", "allow", bash("node tools/x.mjs 'a | gh run watch'")],
    ["wait: a loop in backquotes in a commit message", "allow", call("git commit -m '`while true; do sleep 5; done`'", LONG)],
    ["wait: a # comment that names the wait", "allow", call("ls # then gh run watch 12; while true; do sleep 5; done", LONG)],
    ["wait: bash bin/land --watch", W9, bash("bash /o/bin/land s.json --watch")],
    ["wait: bash -x bin/land --watch", W9, bash("bash -x /o/bin/land s.json --watch")],
    ["wait: bash bin/land without --watch", "allow", call("bash /o/bin/land s.json; echo watched", LONG)],
    ["wait: node with an option before land --watch", W9, bash("node --x land --watch")],
    ["wait: timeout 120001", W9, call("until test -e f; do sleep 5; done", { timeout: 120001 })],
    ["wait: the --agent main thread", W9, call("until test -e f; do sleep 5; done", LONG, AGENT_MAIN)],
    ["wait: an Autopilot Session waits in the background too", W9, bash("gh run watch 12"), null, { WORFY_UNATTENDED: "1", CLAUDE_CODE_ENTRYPOINT: "sdk-ts" }],
    ["wait: run_in_background false is the foreground", W9, call("gh run watch 12", { run_in_background: false })],
    ["wait: a background gh run watch", "allow", call("gh run watch 12 --exit-status", BG)],
    ["wait: a background gh pr checks --watch", "allow", call("gh pr checks 5 --watch", BG)],
    ["wait: a background watch gh", "allow", call("watch -n 30 gh pr checks 5", BG)],
    ["wait: a background land --watch", "allow", call("/opt/harness/bin/land state.json --watch", { ...BG, timeout: 7200000 })],
    ["wait: a background loop with a sleep", "allow", call("until test -e f; do sleep 5; done", { ...BG, timeout: 7200000 })],
    ["wait: a background gh run watch with a pipe still meets the pipe rule", P, call("gh run view 12 && pnpm test | tail", BG)],
    ["wait: a loop with a sleep at timeout 120000", "allow", call("until test -e f; do sleep 5; done", { timeout: 120000 })],
    ["wait: a loop with a sleep at the default timeout", "allow", bash("until test -e f; do sleep 5; done")],
    ["wait: a loop without sleep", "allow", call("for p in 1 2; do gh pr view $p --json state; done", LONG)],
    ["wait: a sleep outside a loop", "allow", call("sleep 60; gh pr checks 5 > c.txt", LONG)],
    ["wait: a sleep after the loop", "allow", call("for p in 1 2; do gh pr view $p --json state; done; sleep 5", LONG)],
    ["wait: the words in quotes", "allow", call('echo "while true; do sleep 5; done; gh run watch 1"; grep -n "land --watch" notes.md', LONG)],
    ["wait: the words in a heredoc body", "allow", call("cat > notes.md <<'MD'\ngh run watch 12\nwhile true; do sleep 5; done\nMD\n", LONG)],
    ["wait: land without --watch", "allow", call('/opt/harness/bin/land state.json; echo "EXIT=$?"', LONG)],
    ["wait: land without --watch in a line that names a watch", "allow", call("/opt/harness/bin/land state.json; gh pr view 5 > watched.txt", LONG)],
    ["wait: land --check", "allow", bash("/opt/harness/bin/land --check 5")],
    ["wait: a test runner's --watch is no land", "allow", bash("node tools/island.mjs --watch")],
    ["wait: a long command that waits for nothing", "allow", call('pnpm build > b.log 2>&1; echo "EXIT=$?"', LONG)],
    ["wait: one gh pr checks", "allow", call("gh pr checks 5 > c.txt 2>&1; echo EXIT=$?", LONG)],
    ["wait: watch on something else", "allow", bash("watch -n 5 ls")],
    ["wait: a subagent's loop", "allow", call("until test -e f; do sleep 5; done", LONG, SUB)],
    ["wait: a subagent's gh run watch", "allow", call("gh run watch 12", LONG, REVIEWER)],
    ["wait: an implementer's loop over no CI", "allow", call("until test -e f; do sleep 5; done", LONG, IMPL)],
    ["wait: Codex, the main thread", "allow", call("gh run watch 12", LONG, CODEX_MAIN)],
    ["wait: Codex, a loop with a sleep", "allow", call("until test -e f; do sleep 5; done", LONG, CODEX_MAIN)],
    ["wait: Monitor's land --watch", "allow", { tool_name: "Monitor", tool_input: { command: "/opt/harness/bin/land state.json --watch" } }],
    // a headless run (`claude -p`, entrypoint sdk-cli) and a Claude Code with background commands off
    ["wait: claude -p waits in the foreground", "allow", call("gh run watch 12", LONG), null, { CLAUDE_CODE_ENTRYPOINT: "sdk-cli" }],
    ["wait: the Agent SDK is no claude -p", W9, call("gh run watch 12", LONG), null, { CLAUDE_CODE_ENTRYPOINT: "sdk-ts" }],
    ["wait: a terminal Session", W9, call("gh run watch 12", LONG), null, { CLAUDE_CODE_ENTRYPOINT: "cli" }],
    ["wait: background commands off (1)", "allow", call("gh run watch 12", LONG), null, { CLAUDE_CODE_DISABLE_BACKGROUND_TASKS: "1" }],
    ["wait: background commands off (true)", "allow", call("gh run watch 12", LONG), null, { CLAUDE_CODE_DISABLE_BACKGROUND_TASKS: "true" }],
    ["wait: the variable set to 0 is on", W9, call("gh run watch 12", LONG), null, { CLAUDE_CODE_DISABLE_BACKGROUND_TASKS: "0" }],
]
EOF

# Runs every case through the guard; prints ok/FAIL lines, the sample's count and the totals.
cat >"$T/run.mjs" <<'EOF'
import { spawnSync } from "node:child_process"
import fs from "node:fs"
import path from "node:path"
import { pathToFileURL } from "node:url"
const [guard, casesFile, sample, R, W, T, L, corpus, skills] = process.argv.slice(2)
const log = path.join(T, "guard.jsonl")
let pass = 0, fail = 0
const ok = (m) => { pass++; console.log(`ok   ${m}`) }
const bad = (m) => { fail++; console.log(`FAIL ${m}`) }
const decide = (input, env = {}) => {
    fs.writeFileSync(log, "")
    const r = spawnSync(process.execPath, [guard], {
        input: JSON.stringify({ cwd: `${T}/elsewhere`, permission_mode: "bypassPermissions", ...input }),
        encoding: "utf8",
        env: { ...process.env, CLAUDE_GUARD_SHELL: "zsh", WORFY_GUARD_LOG: log, ...env },
    })
    let out = {}
    try { out = JSON.parse(r.stdout || "{}").hookSpecificOutput ?? {} } catch {}
    const line = fs.readFileSync(log, "utf8").split("\n")[0]
    return { status: r.status, decision: out.permissionDecision ?? "allow", reason: out.permissionDecisionReason ?? "", rule: line ? JSON.parse(line).rule : null }
}
const cases = (await import(pathToFileURL(casesFile).href)).default({ R, W, L })
for (const [what, want, input, says, env] of cases) {
    const got = decide(input, env)
    const good = got.status === 0 && (want === "allow" ? got.decision === "allow" : got.decision === "deny" && got.rule === want && (!says || (says instanceof RegExp ? says.test(got.reason) : got.reason.includes(says))))
    if (good) ok(`${what} -> ${want}`)
    else bad(`${what}: want ${want}${says ? ` (${says})` : ""}, got ${got.decision} by ${got.rule} (exit ${got.status}): ${got.reason.slice(0, 300)}`)
}
// The sample: commands the old section refused, labelled by hand.
const lines = fs.readFileSync(sample, "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l))
let refused = 0, wrong = 0
const sampleDecisions = []
for (const [n, { command, want }] of lines.entries()) {
    const got = decide({ tool_name: "Bash", tool_input: { command } })
    sampleDecisions.push(got)
    if (got.decision === "deny") refused++
    const good = want === "deny" ? got.decision === "deny" && got.rule === "pipe-exit-code" : got.decision === "allow"
    if (!good) { wrong++; bad(`sample line ${n + 1}: want ${want}, got ${got.decision} by ${got.rule}: ${command.slice(0, 160)}`) }
}
const share = lines.length ? refused / lines.length : 1
lines.length >= 100 ? ok(`the sample holds ${lines.length} commands`) : bad(`the sample holds ${lines.length} commands, under 100`)
wrong === 0 ? ok(`every command of the sample is decided as labelled`) : bad(`${wrong} commands of the sample are decided against their label`)
share <= 0.15 ? ok(`the guard refuses ${refused} of ${lines.length} sample commands (${(share * 100).toFixed(1)} %), at most 15 %`)
    : bad(`the guard refuses ${refused} of ${lines.length} sample commands (${(share * 100).toFixed(1)} %), over 15 %`)
// The property against the guard of main, whose verdicts are data here (`main`, recorded once from main 9fc8c588c):
// a command main refuses is refused unless its line names why the exit code is not lost (`differs`, a closed list), and
// a command main lets through is refused only as `stricter`. The corpus: the sample, every command quoted in the
// review verdicts of this rule and the reviewers' own command sets. A new wrong allow or a new refusal turns it red.
// Each reason must fit its line: a read of the code or pipefail; a quoted `|`; a text utility before a `|`; more than one
// command. A label that fits no part of the line is a typo, not a reason.
const FITS = {
    "exit code kept": /\$\?|\$\{\?\}|\$\{?pipestatus\[1\]|pipefail/,
    "pipe in quotes": /'[^']*\|[^']*'|"[^"]*\|[^"]*"/,
    "text utility": /(^|[\s;&(|])(grep|egrep|rg|cat|sed|awk|head|tail|ls|git|echo|printf|jq|wc|sort|uniq|diff|find|fd|pgrep|tr|cut|nl|tree|xargs|gh\s+(?!pr\s+checks)\S+)\b[^;&|]*\|/,
    "check not piped": /[;\n]|&&/,
}
const REASONS = Object.keys(FITS)
const corpusLines = fs.readFileSync(corpus, "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l))
let broken = 0
for (const [n, { command, want, main, differs }] of [...lines, ...corpusLines].entries()) {
    const got = n < lines.length ? sampleDecisions[n] : decide({ tool_name: "Bash", tool_input: { command } })
    const now = got.decision === "deny" && got.rule === "pipe-exit-code" ? "deny" : "allow"
    const why =
        now !== want ? `want ${want}, got ${got.decision} by ${got.rule}`
        : main === "deny" && now === "allow" && !REASONS.includes(differs) ? `main refuses it and nothing names why the code survives (${differs})`
        : main === "deny" && now === "allow" && !FITS[differs].test(command) ? `the reason "${differs}" does not fit the line`
        : main === "allow" && now === "deny" && differs !== "stricter" ? "main lets it through and it is not marked stricter"
        : main === now && differs ? `marked ${differs}, but main decides the same`
        : ""
    if (why) { broken++; bad(`corpus line ${n + 1}: ${why}: ${command.slice(0, 160)}`) }
}
corpusLines.length >= 100 ? ok(`the review corpus holds ${corpusLines.length} commands`) : bad(`the review corpus holds ${corpusLines.length} commands, under 100`)
broken === 0 ? ok(`every one of ${lines.length + corpusLines.length} commands keeps main's refusal or names why not`) : bad(`${broken} commands break the property against main`)
// The texts of the skills: the main Session runs no wait in the foreground for longer than two minutes. Every block of a
// SKILL.md or a step file that section 9 refuses as a foreground call with a 10-minute timeout stands by the words
// `run_in_background: true` (since the block before it, the last 12 lines at most), and every inline command with such a
// wait by those or "in the background" in its own sentence. A block whose limit (the last `timeout: <ms>` since the block
// before it; 30 minutes without one) is an hour or more prints while it waits: its loops echo, and no `tail` holds back
// what `gh run watch` prints (an Autopilot run stops on a background command silent for an hour). `land --watch` prints
// only at its end: a block or an inline command of it names a limit under an hour (inline — in its paragraph). An
// implementer's files are a subagent's: it waits for no CI, and its e2e lock wait ends after 2 minutes by itself
// (implementer-e2e.md).
const FOR_THE_PERSON = new Set(["pr-fix/SKILL.md: gh pr checks <N> --repo <owner>/<repo> --watch"]) // a command the person is told
const mdFiles = fs.readdirSync(skills, { recursive: true }).map((f) => f.replace(/\\/g, "/")).filter((f) => f.endsWith(".md") && !/(^|\/)implementer-/.test(f)).sort()
// a placeholder (`<N>`, `<state file>`) is no redirection
const isWait = (command) => decide({ tool_name: "Bash", tool_input: { command: command.replace(/<[A-Za-z][^<>\n]*>/g, "X"), timeout: 600000 } }).rule === "foreground-wait"
let waits = 0
const foreground = []
const silent = []
const HOUR = 3600000
// The last `timeout: <ms>` a text names, or undefined.
const limitOf = (text) => [...text.matchAll(/`timeout: (\d+)`/g)].map((m) => Number(m[1])).pop()
// The wait of the deploy blocks: the outputs of ci_run_check in turn, how many times it looked again.
for (const file of ["ship-ticket/step-10-production.md", "epic-wave/step-4-order-deploy-and-documents.md"]) {
    const loop = fs.readFileSync(path.join(skills, file), "utf8").split(/\r?\n/).find((l) => l.startsWith("n=0; until ")) ?? ""
    for (const [what, outputs, want] of [
        ["completed at once", ["completed success"], 0],
        ["no output yet", ["", "completed success"], 1],
        ["no run yet", ["[]", "completed success"], 1],
        ["no run yet, then one in a list", ["[]", '[{"conclusion":"","status":"queued"}]', '[{"conclusion":"success","status":"completed"}]'], 2],
        ...["queued", "in_progress", "pending", "waiting", "requested"].map((s) => [`one run ${s}`, [`completed success\n${s}`, "completed success\ncompleted failure"], 1]),
        ["never completed", ["pending"], 50],
    ]) {
        const answers = outputs.map((o, k) => `(${k === outputs.length - 1 ? "*" : k}) printf '%s' '${o}' ;;`).join(" ")
        const script = `sleep() { :; }; check() { case "$n" in ${answers} esac; }\n${loop.replace("<F deploy.ci_run_check>", "check")}\necho "looked=$n"`
        const r = spawnSync("bash", ["-c", script], { encoding: "utf8", timeout: 60000 })
        loop && r.status === 0 && r.stdout.endsWith(`looked=${want}\n`) ? ok(`${file}: ${what} -> ${want} more looks`) : bad(`${file}: ${what}: want ${want}, got exit ${r.status} ${r.stdout.slice(-60)} ${r.stderr.slice(0, 120)}`)
    }
}
for (const file of mdFiles) {
    const text = fs.readFileSync(path.join(skills, file), "utf8").replace(/\r\n/g, "\n")
    if (/timeout\s+`?600000/.test(text)) foreground.push(`${file}: a Bash call with timeout 600000`)
    for (const [phrase] of text.matchAll(/repeat\s+(the\s+same\s+command|(it|the\s+block|this\s+block)\s+until)/gi)) foreground.push(`${file}: "${phrase.replace(/\s+/g, " ")}"`)
    const parts = text.split(/^[ \t]*```[^\n]*$/m)
    parts.forEach((part, k) => {
        if (k % 2) {
            if (!/watch|sleep/.test(part) || !isWait(part)) return
            waits++
            const before = parts[k - 1].trim().split("\n").slice(-12).join("\n")
            if (!before.includes("`run_in_background: true`")) foreground.push(`${file}: a block waits in the foreground: ${part.trim().split("\n")[0]}`)
            const limit = limitOf(parts[k - 1])
            if (/\bland"?\s[^\n]*--watch/.test(part) && !(limit < HOUR)) silent.push(`${file}: land --watch with no limit under an hour`)
            if ((limit ?? 1800000) < HOUR) return
            if (/gh run watch[^;\n]*\|/.test(part)) silent.push(`${file}: a pipe holds back the lines of gh run watch`)
            for (const [line] of part.matchAll(/^.*\n.*\bsleep \d{2}(?!\d).*$/gm)) if (!line.includes("echo ")) silent.push(`${file}: a loop prints nothing: ${line.trim()}`)
        } else
            for (const paragraph of part.split(/\n\s*\n|\n(?=\s*(?:[-*]|\d+\.)\s)/))
                for (const { 1: code, index } of paragraph.matchAll(/`([^`]*)`/g)) {
                    const command = code.replace(/\s+/g, " ")
                    if (!/watch/.test(command) || FOR_THE_PERSON.has(`${file}: ${command}`)) continue
                    if (!/^(\w+=\S* )?("?\$\{CLAUDE_PLUGIN_ROOT\}|land <)|^gh /.test(command) || !isWait(command)) continue
                    waits++
                    // a sentence ends at a full stop before a new line of thought: a capital, a code span or bold text
                    const end = /\.\s+(?=[A-Z`*])/g
                    const from = Math.max(0, ...[...paragraph.slice(0, index).matchAll(end)].map((m) => m.index + 1), paragraph.slice(0, index).match(/\.\s+$/) ? index : 0)
                    const sentence = paragraph.slice(from, index + code.length + 2) + paragraph.slice(index + code.length + 2).split(end)[0]
                    if (/\bland"?\s.*--watch/.test(command) && !(limitOf(paragraph) < HOUR)) silent.push(`${file}: no limit under an hour: ${command}`)
                    if (!/run_in_background: true|in the background/.test(sentence.replace(/\s+/g, " "))) foreground.push(`${file}: a command waits in the foreground: ${command}`)
                }
    })
}
waits >= 10 ? ok(`the skills hold ${waits} waits`) : bad(`the skills hold ${waits} waits, under 10: the search lost them`)
foreground.length === 0 ? ok("no skill waits in the foreground for longer than two minutes") : foreground.forEach((f) => bad(`skills/${f}`))
silent.length === 0 ? ok("every long wait of the skills prints while it waits") : silent.forEach((f) => bad(`skills/${f}`))
console.log(`node-passed ${pass} node-failed ${fail}`)
EOF

out="$(node "$T/run.mjs" "$GUARD" "$T/cases.mjs" "$SAMPLE" "$R" "$W" "$T" "$L" "$CORPUS" "${SKILLS_DIR:-$HARNESS/skills}" 2>&1)"; rc=$?
printf '%s\n' "$out" | grep -v '^node-'
np="$(printf '%s\n' "$out" | sed -n 's/^node-passed \([0-9]*\) node-failed \([0-9]*\)$/\1/p')"
nf="$(printf '%s\n' "$out" | sed -n 's/^node-passed \([0-9]*\) node-failed \([0-9]*\)$/\2/p')"
if [ "$rc" -ne 0 ] || [ -z "$np" ]; then bad "the case runner failed (exit $rc)"; else pass=$((pass + np)); fail=$((fail + nf)); fi

# --- the real home -----------------------------------------------------------------------
after="$(real_home_snapshot "$REAL_HOME" "$T")"
[ "$before" = "$after" ] && ok "the real ~/.claude and ~/.claude/worfy-harness are unchanged" \
    || bad "the real home changed: $(diff <(printf '%s\n' "$before") <(printf '%s\n' "$after") | head -5)"

echo "passed $pass, failed $fail"
[ "$fail" -eq 0 ]
