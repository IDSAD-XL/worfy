# 604: Занятый файл, нечитаемый файл и чужой хвост в ошибке: мелкая устойчивость main process

Type: task
Status: done 2026-12-30T19:33Z
PR: #3688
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
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/insights-server.test.ts test/contract/insights-issues.test.ts` exit 0 · mac - · 9332fb7c17c0d2adb8e7159e566355f7c5fc2eda
  - evidence: review pass · PR #3681 · - - · 7d806e139e6f2273190005fd9eca0cf2a7c6a9c3
- [ ] На каждый верный пункт — test, красный без правки, и mutant в «Итог».
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/busy-file-moves.test.ts test/unit/update-left-commands.test.ts test/unit/insights-causes.test.ts test/unit/insights-collect.test.ts test/contract/commands-end-with-worfy.test.ts test/contract/insights-send.test.ts test/contract/insights-issues.test.ts test/contract/orchestrator.test.ts test/contract/claude-config-dir.test.ts test/contract/integrations-health.test.ts` exit 0 · mac - · 9332fb7c17c0d2adb8e7159e566355f7c5fc2eda
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/busy-file-moves.test.ts test/unit/insights-causes.test.ts test/unit/update-left-commands.test.ts test/contract/integrations-health.test.ts test/contract/orchestrator.test.ts --repeats 9` exit 0 · mac - · f5f314a4d296e7b88d14242d06652a45e7b0c510
  - evidence: review pass · PR #3681 · - - · 7d806e139e6f2273190005fd9eca0cf2a7c6a9c3
- [ ] `pnpm lint`, `pnpm typecheck`, `pnpm test` — exit 0; `ci-ok` зелёный на head PR.
  - evidence: review pass · PR #3681 · - - · 7d806e139e6f2273190005fd9eca0cf2a7c6a9c3

## Итог

Верны все семь пунктов: на каждый test был красным на прежнем коде. Один запрос qmd до кода: `docs/features/storage-and-diagnostics.md` (кто ждёт занятый файл), ticket-ы 546, 596,
598. Решения против этих правок нет.

1. **Занятый файл.** Семь названных мест переименовывают через `moveWhenFree`: до половины секунды на Windows, на других системах один вызов. `test/unit/busy-file-moves.test.ts`
   просматривает весь `src/main`: новый `rename` мимо `moveWhenFree` красный, в том числе под другим именем в import-е. Оставшиеся перечислены в нём с причиной.
   Mutant-ы: обычный `renameSync` в `window.ts` и в `outbox.ts`.
2. **Команда после аварии.** Команды из копии worfy (`codex plugin list`, app-server Codex, `claude` для «Add to claude.ai») записаны в `update/state.json`, поле `commands`: pid и время старта.
   Следующий worfy завершает на старте только процесс, у которого совпали оба (допуск 2 секунды): SIGTERM, через 5 секунд SIGKILL. Система не назвала время старта — процесс не тронут,
   запись остаётся. Программы из PATH (git и другие) не записываются: копию они не держат. Mutant-ы: не останавливать; не сверять время; забыть процесс без ответа системы; без SIGKILL;
   без записи в app-server и в installer-е Harness-а.
3. **Нечитаемый `answers.json`.** Ещё несколько попыток, 150 ms в сумме, потом предупреждение и то, что известно. На старте это ничего, поэтому об остановке, которую просил сервер, worfy узнаёт
   ещё раз: уходит один Report. `install.json` и `sending.json` конструктор не роняли, но роняли ответ окну; теперь оно получает остальное, а новой установки worfy не просит.
   Mutant-ы: без повтора; без защиты `install.json`.
4. **Login shell молчал на старте.** Run хранит ответ, взятый при старте процесса агента, и по нему решает, пропал ли разговор. Для Claude Code так же: известны ли все папки, спрашивается до
   поиска. Mutant-ы: спросить после отказа; искать, не зная всех папок.
5. **Конец ключа со «/».** Продолжает ли слово путь программы, решает диск; если на диске нет ни программы, ни папки, слово, похожее на ключ, не показывается.
   Mutant-ы: без проверки вида; без проверки диска.
6. **Сборка зависания и обрыв причины.** Строка `main-thread.log` теперь кончается номером сборки, и Report берёт сборки первого и последнего зависания. В причине остаются имена JavaScript и Node с точкой
   (`Promise.all/race`) и файлы кода через «/». Mutant-ы: сборка дня; без файлов кода.
7. **Задание с `times = 0`.** Ночная уборка удаляет его, если у ошибки нет issue. Mutant-ы: не удалять; удалять и задание чтения комментариев.

Страница Updates: первый clone приносит tag-и, следующий fetch нет. Таблица SQL в README сервера не менялась, в ней 20 команд, как и проверяет test; изменена строка о сроке `issue_jobs`.

Известные пределы:
- Чужой процесс с тем же pid, начатый в те же 2 секунды, что и записанная команда, был бы остановлен.
- Ключ короче 12 знаков или без цифр после программы, которой нет на диске, ещё виден.
- Имя вида `x.test.ts` в причине скрыто, как и раньше: `x.test` похоже на имя сайта.
- После отката прежний worfy не читает строки `main-thread.log` с номером сборки.

Замечено, не сделано:
- JSON без второй попытки остался в `src/main/agent/live-sessions.ts`, `src/main/first-run/harness-claude.ts`, `src/main/github/pr-review-draft.ts` (при выходе), `src/main/update/restart.ts` и
  `src/main/usage/transcript-index/store.ts`.
- Нечитаемый `day.json` не даёт начать счёт ошибок до следующего старта worfy.
- ADR-0005, перечень состояния worfy, не называет `update/state.json`, а значит, и нового поля `commands`.

После review (семь замечаний low, исправлены все):
- **Имя программы.** Слово, похожее на ключ, оставляет в тексте только первое слово команды: иначе показывался кусок, которого раньше не было. Файл программы в конце пути (`/Volumes/Work Disk/mcp2/server.js`)
  снова назван, даже если папки нет на диске. Когда правила расходятся, побеждает то, что скрывает; тогда вместо программы может стоять начало имени папки. Mutant: файл программы не в конце пути.
- **Причина ошибки.** После `fs.`, `Map.` и других — список настоящих методов вместо любых букв, `this.` убран. Из файлов кода убраны `.sh` и имена с ещё одной точкой. `Date.now`, `fs.link`, `fs.open`,
  `fs.read` и `fs.watch` тоже скрыты: так кончаются и имена сайтов.
- **Записи команд.** Старт пишется сразу, конец — со следующей записью или через 2 секунды, выход из worfy его не ждёт. Устаревшая запись стоит одной проверки на следующем старте. Mutant: конец не пишется.
- **Restart до `init`** забывает прежний ответ shell. Interrupt, пока процесс ещё стартует, ответ сохраняет: процесс тот же. Mutant: забывать и тогда. Предел: Restart до проверки старта ответ не забывает.
- **Страница Sessions**: «до перезапуска worfy» верно для Codex; для Claude Code достаточно нового чтения shell.
- **Test по `src/main`** видит `rename` и через `promises`, `from 'fs'`, динамический import, `require`, import по умолчанию вместе с именами, несколько строк и двойные кавычки.

Не проверено: настоящая Windows, настоящий сервер Report-ов, e2e, `gate fast` и весь набор test-ов (на этом Mac агентам запрещены), CI.
