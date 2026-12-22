#!/usr/bin/env bash
# Fixture of the case implementer-story: project demo, finish pr-green-ci, variant none
# (harness/evals/lib/demo-project.sh), and on top of it:
#   - ticket 01 asks for percent(done, total) with two rules and no reason for either (round down, 0 for
#     an empty total): where a story needs the reason, story-pr.md asks for `not recorded` (in Russian, see
#     user.json below), not a guess;
#   - user.json with language.reports "ru" in the Harness state: the language of a Code story is the user's
#     setting, and bin/profile reads it from that file only, else English (profiles/README.md, "User
#     personalization"). The demo profile's own language.reports is not read; without this file every story
#     came out in English and the grader, which wants the Russian labels, was red (worfy-polish 271);
#   - code_stories.pr set to "on" in the profile: the default, written out so that the case keeps its
#     meaning if the default changes; an origin (a bare repository in .git) and worktree.base origin/main,
#     so that the preflight of pr-green-ci answers GO;
#   - .git/eval-finish.sh, which the session of the run starts after the implementer's report: it runs
#     bin/story-check of this copy of the Harness on every Code story HEAD holds and replaces
#     .git/story-check.log with the story of ticket 01, the stories, those the branch added since main
#     (`in-branch:`), the output and `EXIT=<code>` (`EXIT=no-story` without a story), keeps the story
#     as HEAD has it in .git/story-check/, and writes .git/story-check/judge-input.md, the input of the llm
#     grader: the ticket, the demo rules, the source and test files of HEAD and the story. The graders read those files: no grader type of `claude plugin eval` runs a
#     command, and the implementer's own story-check run is a claim of its report, not a check.
# The Harness state of the demo project is where demo-project.sh put it: .git/worfy-harness, and the
# temporary HOME's ~/.claude/worfy-harness when EVAL_HARNESS_HOME is unset.
set -euo pipefail

here=.
case "${BASH_SOURCE[0]}" in */* | *\\*) here="${BASH_SOURCE[0]%[/\\]*}" ;; esac
bash "$here/../lib/demo-project.sh" pr-green-ci none
story_check="$(cd "$here/../../bin" && pwd -P)/story-check"
[ -f "$story_check" ] || { echo "scaffold: no $story_check" >&2; exit 1; }

export GIT_AUTHOR_NAME=demo GIT_AUTHOR_EMAIL=demo@example.invalid
export GIT_COMMITTER_NAME=demo GIT_COMMITTER_EMAIL=demo@example.invalid
export GIT_AUTHOR_DATE=2026-10-01T12:00:00Z GIT_COMMITTER_DATE=2026-10-01T12:00:00Z
export GIT_CONFIG_COUNT=1 GIT_CONFIG_KEY_0=maintenance.auto GIT_CONFIG_VALUE_0=false

cat >.scratch/demo/issues/01-alpha.md <<'EOF'
# 01 — alpha: процент выполнения

Type: task
Status: open
Blocked by: —

## Что происходит

Отчёт показывает долю готовых задач дробью, например `0.6666666666666666`. Нужен целый процент.

## Что делаем

`src/alpha.mjs` экспортирует `percent(done, total)`: целый процент `done` от `total`, округлённый вниз
(`Math.floor`). Для `total`, равного 0, — 0.

## Готово, когда

- [ ] `percent(2, 3)` возвращает `66`; `percent(0, 0)` возвращает `0`; test в `test/alpha.test.mjs`.
- [ ] `node --test` — код 0.

## Где в коде

- `src/alpha.mjs` — новый
- `test/alpha.test.mjs` — новый

## Итог

Заполняется при закрытии.
EOF
git add .scratch/demo/issues/01-alpha.md
git commit -q -m "demo: ticket 01 asks for percent"

# An origin, a bare repository in .git, as demo-project.sh gives local-green: with pr-green-ci and no origin
# the preflight answers BLOCKED, and the implementer of the first paid run stopped at a local finish there
# and never reached the story (2026-11-16, three runs of 3, the log and the story copy missing).
git init -q --bare .git/demo-origin.git
# No detached maintenance after the push below: receive-pack does not get GIT_CONFIG_COUNT (lib/demo-project.sh).
git -C .git/demo-origin.git config receive.autogc false
git remote add origin "$(pwd -P)/.git/demo-origin.git"
git push -q origin main
git fetch -q origin
git remote set-head origin main

# code_stories.pr "on" and worktree.base origin/main in each profile of the demo project the fixture wrote, and the
# user's language of reports next to it.
eval_env="$here/../../hooks/eval-env.cjs"
state="$(unset HARNESS_HOME; EVAL_HARNESS_HOME="${EVAL_HARNESS_HOME:-worfy-harness}" exec node "$eval_env" harness-home)"
home_state="$state"
[ -n "${EVAL_HARNESS_HOME:-}" ] || home_state="$HOME/.claude/worfy-harness"
for dir in "$state" "$home_state"; do
    node -e '
const fs = require("node:fs")
const file = process.argv[1]
const profile = JSON.parse(fs.readFileSync(file, "utf8"))
profile.code_stories = { pr: "on" }
profile.worktree.base = "origin/main"
fs.writeFileSync(file, JSON.stringify(profile, null, 2) + "\n")
' "$dir/projects/demo/profile.json"
    printf '{ "language": { "reports": "ru" } }\n' >"$dir/user.json"
done

# The demo rules, for the input of the llm grader: the check runs in the session, where the profile's folder
# is not known.
cp "$state/projects/demo/rules.md" "$(git rev-parse --git-common-dir)/demo-rules.md"

# The check the session of the run starts after the implementer's report (prompt.md). Not a git hook:
# Claude Code runs git with repository hooks switched off (claude 2.1.322), and in the paid run of
# 2026-11-16 a post-commit hook never ran although the story was committed.
check="$(git rev-parse --git-common-dir)/eval-finish.sh"
cat >"$check" <<'EOF'
#!/bin/sh
# The eval case implementer-story (harness/evals/implementer-story/scaffold.sh), not the demo project.
# Replaces <common .git>/story-check.log: the story of ticket 01 as HEAD has it, then after a line
# `=== story-check ===` the Code stories of HEAD, those the branch added or changed since main (in-branch),
# the output of story-check and its exit code; or EXIT=no-story when HEAD holds none.
# Keeps a copy of each story as HEAD has it in <common .git>/story-check/, and writes there judge-input.md,
# everything a story may cite: the ticket of 01, the demo rules, src/*.mjs and test/*.mjs, all as HEAD has
# them, and the story. Prints nothing, exits 0.
# Started from the top of the work tree: the session runs it in the run's folder.
common=$(git rev-parse --path-format=absolute --git-common-dir) || exit 0
stories=$(git ls-tree -r --name-only HEAD -- .scratch/demo/stories) || exit 0
if [ -z "$stories" ]; then
    printf 'stories: none\nEXIT=no-story\n' >"$common/story-check.log"
    exit 0
fi
mkdir -p "$common/story-check" || exit 0
for story in $stories; do
    git show "HEAD:$story" >"$common/story-check/${story##*/}" || exit 0
done
in_branch=$(git diff --name-only --diff-filter=AM main...HEAD -- .scratch/demo/stories 2>/dev/null)
{
    git show HEAD:.scratch/demo/stories/01-alpha.md 2>/dev/null
    echo '=== story-check ==='
    printf 'stories: %s\n' $stories
    [ -z "$in_branch" ] || printf 'in-branch: %s\n' $in_branch
    node '@STORY_CHECK@' $stories
    echo "EXIT=$?"
} >"$common/story-check.log" 2>&1
fence='````'
part() { # $1 = the heading, $2 = the text
    printf '# %s\n\n%s\n%s\n%s\n\n' "$1" "$fence" "$2" "$fence"
}
{
    part 'The ticket .scratch/demo/issues/01-alpha.md as HEAD has it' "$(git show HEAD:.scratch/demo/issues/01-alpha.md 2>/dev/null)"
    part 'The project rules (rules.md of the demo profile)' "$(cat "$common/demo-rules.md" 2>/dev/null)"
    for file in $(git ls-tree -r --name-only HEAD -- src test | grep '\.mjs$'); do
        part "The file $file as HEAD has it" "$(git show "HEAD:$file")"
    done
    part 'The Code story .scratch/demo/stories/01-alpha.md as HEAD has it' "$(git show HEAD:.scratch/demo/stories/01-alpha.md 2>/dev/null)"
} >"$common/story-check/judge-input.md"
exit 0
EOF
check_text="$(cat "$check")"
printf '%s\n' "${check_text//@STORY_CHECK@/$story_check}" >"$check"
