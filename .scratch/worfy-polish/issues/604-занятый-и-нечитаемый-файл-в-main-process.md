# 604: Занятый файл, нечитаемый файл и чужой хвост в ошибке: мелкая устойчивость main process

Type: task
Status: open
Blocked by: None — can start immediately
Source: остатки worfy-polish 575, 586, 598, worfy-insights 05, 06, 08, проверены по коду 30 декабря 2026

Кто: агент. Глубина review — `medium`. Номера строк — по head-у batch 68 (6a15402ea), места искать по словам.

## Что получает человек

На Windows файл, занятый антивирусом на секунду, больше не стоит положения окна, секрета связи или отчёта. Update не ждёт две минуты команду, оставшуюся после аварии.

## Что строить

1. `rename` без второй попытки: `src/main/window.ts:39`, `src/main/insights/outbox.ts:29` и `:41`, `src/main/link/secrets.ts:111` и `:167`, `src/main/harness/qmd.ts:188`, `src/main/ipc/first-run.ts:309`. Взять `moveWhenFree`, как в `src/main/storage/json-file.ts`. Test по всему `src/main`: новый `rename` JSON-файла мимо неё — красный.
2. `src/main/update/left-process.ts`: короткую команду-помощник (`codex plugin list` и подобные), оставшуюся после аварии worfy, следующая worfy не знает, и она держит Update до 120 секунд. Записывать pid и время старта и таких команд; останавливать только процесс, у которого совпали оба.
3. `src/main/insights/service.ts:135`: `answers.json` без права чтения роняет конструктор. Рядом проверить `install.json` и `sending.json`.
4. `src/main/storage/vendor-homes.ts:227` и `src/main/agent/orchestrator.ts:1137`: login shell молчал в начале run-а, и разговор Orchestrator-а считается пропавшим. Запомнить на старте, ответил ли он.
5. `src/main/integrations/proxy.ts:287`: в тексте ошибки локального сервера виден хвост ключа, в котором есть «/» и который стоит сразу за путём программы.
6. `src/main/insights/collect.ts:586`: зависание main thread получает сборку дня, а не случая. `src/main/insights/diagnose/cause.ts:15`: причина обрывается на слове с точкой рядом с «/».
7. `insights-server/src/store.ts:369`: задание с `times = 0` после ручного удаления строки никто не берёт.

По каждому пункту: сначала красный test. Красным не стал — пункт неверен, в «Итог» — почему, и код не меняется.

## Где в коде

- `src/main/storage/move.ts` и места из списка
- `insights-server/src/store.ts`
- `docs/features/updates.md:203` и русская страница: фраза «fetches no tags» неверна для первого clone (`src/main/update/build.ts:566`)

## Готово, когда

- [ ] `test/contract/insights-server.test.ts` зелёный, число SQL-команд в README верное.
- [ ] На каждый верный пункт — test, красный без правки, и mutant в «Итог».
- [ ] `pnpm lint`, `pnpm typecheck`, `pnpm test` — exit 0; `ci-ok` зелёный на head PR.
