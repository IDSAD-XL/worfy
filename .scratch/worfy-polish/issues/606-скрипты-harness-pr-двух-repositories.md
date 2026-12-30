# 606: Скрипты Harness: PR двух repositories, ADR с нелатинским именем, commit документов и тяжёлые проверки

Type: task
Status: open
Blocked by: None — can start immediately
Source: остатки worfy-polish 550, 585, 594, 598, 599, проверены по коду 30 декабря 2026

Кто: агент. Глубина review — `medium`. Номера строк — по head-у batch 68 (6a15402ea), места искать по словам.

## Что получает человек

В Project из нескольких repositories сводка волны не называет чужой Ticket «в работе». Номер ADR с нелатинским именем файла не выдаётся второй раз. Очередь тяжёлых проверок на Windows держит место, пока проверка идёт.

## Что строить

1. `harness/bin/wave-brief:287` и `src/main/mcp/app-reads.ts:102`: `PR: #N` без имени в Ticket-е двух repositories подходит к PR любой из них. Правило то же, что в приложении (`src/shared/workflow/rows.ts`).
2. `harness/bin/preflight:661`: `git ls-tree` без `-z` отдаёт имя с нелатинскими буквами в кавычках, и его номер не виден. Найти все такие чтения имён файлов в `harness/bin` и `harness/lib`.
3. `harness/bin/land:1926`: commit документов выполняет hooks Project-а; в новом worktree husky 8 может его остановить. Сначала показать это test-ом на настоящем hook-е. Подтвердилось — отключить hooks только у этого commit-а (в нём одни файлы Ticket-ов, свою проверку `land` делает сам), решение — в «Итог».
4. `harness/lib/heavy-queue.cjs:30`: на Windows записан pid `cmd.exe`, а не самой проверки: после жёсткой остановки место освобождается, пока проверка идёт.
5. `harness/hooks/guard.mjs:219` и `:455`: `env A-B=x tsc` не считается тяжёлой проверкой.

По каждому пункту: сначала красный test. Красным не стал — пункт неверен, в «Итог» — почему, и код не меняется.

## Где в коде

- `harness/bin/`, `harness/lib/`, `harness/hooks/` и их `*.test.sh`
- `src/main/mcp/app-reads.ts`

## Готово, когда

- [ ] Каждый `*.test.sh`, который называет изменённый файл, зелёный: список и exit code — в «Итог».
- [ ] Файлы Harness не называют Ticket-ы и пути worfy.
- [ ] На каждый верный пункт — test, красный без правки, и mutant в «Итог».
- [ ] `pnpm lint`, `pnpm typecheck`, `pnpm test` — exit 0; `ci-ok` зелёный на head PR.
