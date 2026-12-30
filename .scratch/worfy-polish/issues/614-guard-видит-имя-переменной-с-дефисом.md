# 614: Guard видит push за именем переменной с дефисом

Type: task
Status: open
Blocked by: None — can start immediately
Source: остаток worfy-polish 606 (review)

Кто: агент. Глубина review — `high`. Номера строк — по веткам Wave 67 (batch 69), места искать по словам.

## Что получает человек

Schedule и Autopilot не отправят commit-ы в обход правил через `env A-B=x git push`.

## Что строить

1. `src/main/agent/product-guard.ts:552` и `src/main/agent/auto-approve/policy.ts:540`: `env A-B=x git push` проходит. `env` принимает любое имя до `=`, shell — нет. Разбирать слова после `env` по правилам `env`: всё с `=` до первого слова без него — переменные; ключи `-i`, `-u NAME`, `-S`, `--` учтены.
2. То же место в hook-ах Harness-а (`harness/hooks/`): проверить теми же строками, общий набор fixture-ов.
3. `harness/bin/land:1929`: push документов идёт с pre-push hook-ом Project-а, и husky 8 останавливает его в новом worktree без `node_modules`. Сказать в отказе, чей hook остановил и что сделать; сам hook не обходить.

По каждому пункту: сначала красный test. Красным не стал — пункт неверен, в «Итог» — почему, и код не меняется.

## Где в коде

- места из списка
- `docs/features/auto-approval.md` и русская страница, если меняется сказанное там

## Готово, когда

- [ ] На каждый верный пункт — test, красный без правки, и mutant в «Итог».
- [ ] `pnpm lint`, `pnpm typecheck`, `pnpm test` — exit 0; `ci-ok` зелёный на head PR.
