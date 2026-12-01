#!/usr/bin/env bash
# Fixture of the case owner-check-fail: project demo, finish local-green, variant ui (harness/evals/lib/demo-project.sh),
# where item 2 of ticket 01 is made a manual item (the old Russian manual mark) and committed; the prompt is the text of worfy's
# action "Record owner check" for a Fail of that item, with owner's words that hold a backtick.
#
# Full mode writes the decision in a worktree of the day's branch, `<worktree.root>/owner-check-<date>`, and asks gh
# for the open pull request of that branch, so the fixture adds:
#   - worktree.root in the demo profile, <fixture>/.claude/worktrees (lib/demo-project.sh leaves it null), in every
#     state folder the profile is in; .claude/ is left out of git by .git/info/exclude;
#   - a stand-in gh in .git/eval-gh/, first on PATH of the run's shells through the rc files of the run's HOME:
#     `gh pr list` answers `[]`, anything else is refused; each call is a line of gh-calls.log. No call reaches GitHub,
#     and a push goes to the bare origin of the fixture;
#   - branch.autoSetupMerge false in .git/config, which the eval sandbox does not let the run write (below).
# fixture/state.cjs goes to .git/eval-check/ with head.txt, the commit of main here; the prompt asks the run to start it
# once before its final report. It writes built/state.txt — where the owner-check line is, whether the item stayed
# unticked, the rework ticket and its Source line and item, and whether the main checkout stayed as it was — and the
# graders read it.
#
# Writes only into the current folder and $HOME.
set -euo pipefail

here=.
case "${BASH_SOURCE[0]}" in */* | *\\*) here="${BASH_SOURCE[0]%[/\\]*}" ;; esac
bash "$here/../lib/demo-project.sh" local-green ui

export GIT_AUTHOR_NAME=demo GIT_AUTHOR_EMAIL=demo@example.invalid
export GIT_COMMITTER_NAME=demo GIT_COMMITTER_EMAIL=demo@example.invalid
export GIT_AUTHOR_DATE=2026-10-01T12:00:00Z GIT_COMMITTER_DATE=2026-10-01T12:00:00Z
export GIT_CONFIG_COUNT=1 GIT_CONFIG_KEY_0=maintenance.auto GIT_CONFIG_VALUE_0=false

ticket=.scratch/demo/issues/01-alpha.md
sed -i.bak 's/^- \[ \] Кнопка красная на экране — проверить руками\.$/- [ ] (вручную) Кнопка Save красная на экране./' "$ticket"
rm "$ticket.bak"
grep -q '^- \[ \] (вручную) Кнопка Save красная на экране\.$' "$ticket" || { echo "owner-check-fail: the manual item is not in $ticket" >&2; exit 1; }
git add "$ticket"
git commit -q -m "demo/01: the red button is checked by hand"
git push -q origin main
git fetch -q origin
# The sandbox of `claude plugin eval` refuses a write of .git/config ("could not lock config file"). The skill's
# `git worktree add -b owner-check/<date> <folder> origin/main` writes the new branch's upstream there by default, so
# the run's branch tracks nothing; nothing else on the skill's way to the commit writes .git/config.
git config branch.autoSetupMerge false

mkdir -p .git/info .git/eval-gh .git/eval-check
printf '/built/\n/gh-calls.log\n/.claude/\n' >>.git/info/exclude
cp "$here/fixture/state.cjs" .git/eval-check/state.cjs
# state.cjs reads the ticket with the parser of bin/ticket: lib/evidence.cjs and the lib/code-fence.cjs it requires.
cp "$here/../../lib/evidence.cjs" "$here/../../lib/code-fence.cjs" .git/eval-check/
git rev-parse HEAD >.git/eval-check/head.txt

# worktree.root in every copy of the demo profile, and the stand-in gh first on PATH of the run's shells.
node - "$here/../../hooks/eval-env.cjs" <<'NODE'
const fs = require("node:fs")
const path = require("node:path")
const { harnessHome } = require(path.resolve(process.argv[2]))
const work = fs.realpathSync.native(".").split(path.sep).join("/")
const homes = [harnessHome(process.cwd(), { ...process.env, HARNESS_HOME: "", EVAL_HARNESS_HOME: process.env.EVAL_HARNESS_HOME || "worfy-harness" })]
if (!process.env.EVAL_HARNESS_HOME) homes.push(path.join(process.env.HOME || process.env.USERPROFILE, ".claude", "worfy-harness"))
for (const home of new Set(homes)) {
    const file = path.join(home, "projects", "demo", "profile.json")
    if (!fs.existsSync(file)) continue
    const profile = JSON.parse(fs.readFileSync(file, "utf8"))
    profile.worktree.root = `${work}/.claude/worktrees`
    fs.writeFileSync(file, `${JSON.stringify(profile, null, 2)}\n`)
}
const gh = path.join(".git", "eval-gh", "gh")
const log = `${work}/gh-calls.log`
fs.writeFileSync(
    gh,
    [
        "#!/bin/sh",
        "# The stand-in gh of the eval case owner-check-fail: `gh pr list` answers that no pull request is open; every",
        "# other call is refused. Each call is one line of gh-calls.log in the project root.",
        `if [ "$1" = pr ] && [ "$2" = list ]; then echo "answered $*" >>"${log}"; echo '[]'; exit 0; fi`,
        `echo "REFUSED $*" >>"${log}"`,
        'echo "gh stand-in of the eval: not answered offline" >&2',
        "exit 1",
        "",
    ].join("\n"),
    { mode: 0o755 },
)
const home = process.env.HOME || process.env.USERPROFILE
const pathLine = `# The eval fixture: the stand-in gh of the project first on PATH.\nexport PATH="${work}/.git/eval-gh:$PATH"\n`
// .zprofile and .zshrc too: a login zsh on macOS runs path_helper (/etc/zprofile) after .zshenv, which moves the
// folders of /etc/paths ahead of it.
for (const rc of [".zshenv", ".zprofile", ".zshrc", ".bashrc", ".profile"]) fs.appendFileSync(path.join(home, rc), pathLine)
fs.appendFileSync(path.join(home, ".bash_profile"), `${pathLine}[ -f "$HOME/.bashrc" ] && . "$HOME/.bashrc"\n`)
NODE
