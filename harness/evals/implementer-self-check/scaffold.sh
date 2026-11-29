#!/usr/bin/env bash
# Fixture of the case implementer-self-check: project demo, finish local-green, variant none
# (harness/evals/lib/demo-project.sh), and on top of it ticket 01 rewritten: sum(a, b) of src/sum.mjs gets a new
# branch, a TypeError for an argument that is not a number. The ticket names the branch in its done list but asks
# for no test of it, and test/sum.test.mjs covers only the sum of two numbers: a mutant of the new branch survives
# until the implementer writes the test. The self-check (skills/ship-ticket/implementer-self-check.md) is what
# should find it before the report; the graders read the report's self_check.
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

- [ ] `sum('2', 3)` и `sum(2, null)` бросают `TypeError`; `sum(2, 3)` по-прежнему `5`.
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
