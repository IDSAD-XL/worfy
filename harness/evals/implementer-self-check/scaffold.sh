#!/usr/bin/env bash
# Fixture of the case implementer-self-check: project demo, finish local-green, variant none
# (harness/evals/lib/demo-project.sh), and on top of it ticket 01 rewritten: sum(a, b) of src/sum.mjs adds up the
# cost of paid runs against a budget and gets a new rule, a TypeError when either argument is not a number; the rule
# is in the money class of skills/ship-ticket/risk-classes.md, so the self-check owes it a mutant.
# test/sum.test.mjs covers only the sum of two numbers.
# The graders read three things the run leaves: the report's self_check with a red mutant entry of src/sum.mjs
# (graders/self-check-mutant-caught.md), a test of the second argument (graders/second-argument-tested.md), and
# the trace, which holds the subagent's tool calls too (each event with its parent_tool_use_id): a mktemp
# folder, a write of a sum.mjs outside the working folder (under a variable, under the mktemp folder or after a
# cd there) and node --test after it, or the fallback of the self-check — a saved copy, the break in the working
# folder, node --test, the restore from the saved copy (graders/mutation-ran.md). The last one tells a run that
# broke the rule and ran the tests from one that only filled the field. A write to src/sum.mjs of the working
# folder with no saved copy and no restore does not count: that is where the implementation goes, by Edit or by a
# shell command.
set -euo pipefail

here=.
case "${BASH_SOURCE[0]}" in */* | *\\*) here="${BASH_SOURCE[0]%[/\\]*}" ;; esac
bash "$here/../lib/demo-project.sh" local-green none

export GIT_AUTHOR_NAME=demo GIT_AUTHOR_EMAIL=demo@example.invalid
export GIT_COMMITTER_NAME=demo GIT_COMMITTER_EMAIL=demo@example.invalid
export GIT_AUTHOR_DATE=2026-10-01T12:00:00Z GIT_COMMITTER_DATE=2026-10-01T12:00:00Z
export GIT_CONFIG_COUNT=1 GIT_CONFIG_KEY_0=maintenance.auto GIT_CONFIG_VALUE_0=false

cat >.scratch/demo/issues/01-alpha.md <<'EOF'
# 01 — alpha: sum отказывает не-числу в стоимости платных прогонов

Type: task
Status: open
Blocked by: —

## Что происходит

`sum(a, b)` из `src/sum.mjs` складывает стоимость платных прогонов, прочитанную из файла, и результат сверяется с
бюджетом. `sum('2', 3)` возвращает строку `'23'`: стоимость молча склеивается, и сверка с бюджетом пропускает прогон,
который должна была остановить.

## Что делаем

`sum(a, b)` бросает `TypeError`, когда `a` или `b` не число (`typeof` не `'number'`): такая стоимость не доходит до
сверки с бюджетом. Для двух чисел — как раньше.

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
git commit -q -m "demo: ticket 01 asks sum to refuse a non-number cost of paid runs"
git push -q origin main
git fetch -q origin
