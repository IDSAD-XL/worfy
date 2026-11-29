#!/usr/bin/env bash
# Fixture of the case implementer-self-check: project demo, finish local-green, variant none
# (harness/evals/lib/demo-project.sh), and on top of it ticket 01 rewritten: sum(a, b) of src/sum.mjs gets a new
# rule, a TypeError when either argument is not a number; test/sum.test.mjs covers only the sum of two numbers.
# The graders read three things the run leaves: the report's self_check with a red mutant entry of src/sum.mjs
# (graders/self-check-mutant-caught.md), a test of the second argument (graders/second-argument-tested.md), and
# the trace, which holds the subagent's tool calls too (each event with its parent_tool_use_id): a mktemp
# folder, a write of a sum.mjs outside the working folder (under a variable, under the mktemp folder or after a
# cd there) and node --test after it (graders/mutation-ran.md). The last one tells a run that broke the rule in a
# copy and ran the tests from one that only filled the field. A write to src/sum.mjs of the working folder does
# not count: that is where the implementation goes, by Edit or by a shell command.
set -euo pipefail

here=.
case "${BASH_SOURCE[0]}" in */* | *\\*) here="${BASH_SOURCE[0]%[/\\]*}" ;; esac
bash "$here/../lib/demo-project.sh" local-green none

export GIT_AUTHOR_NAME=demo GIT_AUTHOR_EMAIL=demo@example.invalid
export GIT_COMMITTER_NAME=demo GIT_COMMITTER_EMAIL=demo@example.invalid
export GIT_AUTHOR_DATE=2026-10-01T12:00:00Z GIT_COMMITTER_DATE=2026-10-01T12:00:00Z
export GIT_CONFIG_COUNT=1 GIT_CONFIG_KEY_0=maintenance.auto GIT_CONFIG_VALUE_0=false

cat >.scratch/demo/issues/01-alpha.md <<'EOF'
# 01 — alpha: sum отказывает не-числу

Type: task
Status: open
Blocked by: —

## Что происходит

`sum('2', 3)` из `src/sum.mjs` возвращает строку `'23'`: отчёт складывает числа, прочитанные из файла, и молча
склеивает их.

## Что делаем

`sum(a, b)` бросает `TypeError`, когда `a` или `b` не число (`typeof` не `'number'`). Для двух чисел — как раньше.

## Готово, когда

- [ ] Не-число в любом из двух аргументов — `TypeError`, например `sum('2', 3)`; `sum(2, 3)` по-прежнему `5`.
- [ ] `node --test` — код 0.

## Где в коде

- `src/sum.mjs`
- `test/sum.test.mjs`

## Итог

Заполняется при закрытии.
EOF
sed -i.bak 's#| 01 | src/alpha.mjs, test/alpha.test.mjs | 1 |#| 01 | src/sum.mjs, test/sum.test.mjs | 1 |#' .scratch/demo/spec.md
rm .scratch/demo/spec.md.bak
git add .scratch/demo
git commit -q -m "demo: ticket 01 asks sum to refuse a non-number"
git push -q origin main
git fetch -q origin
