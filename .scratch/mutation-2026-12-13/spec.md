# Mutation testing 2026-12-13 — test-ы, которые не замечают поломку кода

Status: ready-for-agent
Базовый коммит: `9bd6ece6f`
Источник: mutation testing Orchestrator-а 2026-12-13, 65 mutant-ов, 16 файлов кода, влитого с 2026-12-09.

Mutant — копия кода с одной намеренной поломкой (условие перевёрнуто, строка удалена, граница сдвинута). Каждый mutant
ставился отдельно, после него запускались test-ы того же файла (`node scripts/vitest-electron.mjs <tests>`), потом
изменение снималось через `git checkout`. Если test-ы остаются зелёными, mutant «выжил»: код можно сломать так, и
никакой test этого не заметит. Итог: 41 mutant убит, 19 выжили, 5 эквивалентны (код с ними ведёт себя так же, как
без них).

Каждый Ticket этого Epic-а добавляет test, который убивает выживший mutant. Код меняется, только если новый test
покажет, что код и сейчас неверен. Находки HIGH и MED стали Ticket-ами. Находки LOW — только таблица: по правилу
владельца находки LOW Ticket-ами не становятся.

Все `файл:строка` ниже Orchestrator перечитал (`sed -n`) на `d9356bf99` (origin/main на момент записи). Ни один из 16
файлов между `9bd6ece6f` и `d9356bf99` не менялся, поэтому номера строк одни и те же на обоих коммитах.

## Файлы

| Файл | создано / убито / выжило (эквивалентных) |
|---|---|
| `src/main/integrations/auth/tokens.ts` | 5 / 2 / 3 |
| `src/main/integrations/auth/oauth.ts` | 4 / 4 / 0 |
| `src/main/integrations/store.ts` | 4 / 3 / 1 |
| `src/shared/integrations/plugin-catalogue.ts` | 4 / 3 / 0 (1) |
| `src/shared/integrations/catalogue.ts` | 3 / 3 / 0 |
| `src/main/ipc/epic.ts` | 5 / 3 / 1 (1) |
| `src/shared/ipc/epic-edit.ts` | 3 / 0 / 2 (1) |
| `src/main/workflow/main-ref.ts` | 4 / 3 / 1 — по чтению убит, см. «Отброшено» |
| `src/main/work-track/service.ts` | 4 / 3 / 1 |
| `src/shared/agent-turn/time.ts` | 4 / 2 / 1 (1) |
| `src/shared/agent-turn/model.ts` | 4 / 2 / 2 |
| `src/main/vendors/codex/limits.ts` | 4 / 3 / 1 |
| `src/main/vendors/codex/history.ts` | 4 / 3 / 1 |
| `src/main/vendors/account-folders.ts` | 5 / 3 / 2 |
| `src/main/usage/transcript-index/protocol.ts` | 4 / 1 / 2 (1) |
| `src/main/agent/app-orchestrators.ts` | 4 / 3 / 1 |

## Выжившие — HIGH

| № | Адрес | Mutant и что теряет человек | Test, который его убивает | Куда |
|---|---|---|---|---|
| H1 | `src/main/agent/app-orchestrators.ts:314` (`previous` в `restartCheckParts`, с `:301`) | `ours` всегда `true`: Claude Code, который человек сам запустил в terminal на той же Session (`entrypoint: 'cli'`), принимается за брошенный процесс worfy, и после перезапуска worfy он получает SIGKILL (`kill`, `:327`) | `previous()` с живой записью `entrypoint: 'cli'`, чей родитель ушёл (`parentState` даёт `orphan`), возвращает `orphan: false` | Ticket 01 |
| H2 | `src/main/vendors/account-folders.ts:135` (`ENV_LEFT_BEHIND`, с `:126`) | `'AWS_SESSION_TOKEN'` убран из списка: «Copy settings» уносит облачный token в новый аккаунт. Test (`test/contract/vendor-account-folders.test.ts:196`) кладёт в `env` 6 имён из 11 (и 2 переменные, которые остаются); не проверены `ANTHROPIC_CUSTOM_HEADERS`, `ANTHROPIC_FOUNDRY_API_KEY`, `AWS_ACCESS_KEY_ID`, `AWS_SECRET_ACCESS_KEY`, `AWS_SESSION_TOKEN` | fixture `env` со всеми 11 именами списка: ни одно не доходит до копии | Ticket 02 |
| H4 | `src/main/usage/transcript-index/protocol.ts:126` (`answersOf`, с `:122`) | `homes` обрезан до первой папки: Run-ы и ledger второго аккаунта Claude тихо пропадают | `answersOf` с двумя папками Claude и Run-ом во второй находит этот Run | Ticket 04 |
| H5 | `src/main/usage/transcript-index/protocol.ts:89` (`runFile`, с `:87`) | `runFile` всегда берёт путь в первой папке: transcript Run-а из второй папки не читается (тот же класс поломки, путь usage service) | `runFile([a, b], root, session)`, файл есть только в `b`: возвращён путь в `b` | Ticket 04 |

## Выжившие — MED

| № | Адрес | Mutant и что теряет человек | Test, который его убивает | Куда |
|---|---|---|---|---|
| M1 | `src/shared/ipc/epic-edit.ts:60` (`target.epic`) | без `.regex(EPIC_NAME)` Epic `'../..'` проходит схему; `readOnlyReason` (`src/main/ipc/epic.ts:409`) считает файлом Epic-а всё под `<ticketsRoot>/../..`, и код продукта открывается для правки | `epic.edit` с Epic `'../..'` отклонён схемой | Ticket 05 |
| M2 | `src/shared/ipc/epic-edit.ts:17` (`OBJECT_ID`) | ослабленный `OBJECT_ID`: blob из запроса уходит в `git cat-file blob <blob>` (`src/main/ipc/epic-edit.ts:100`), и `HEAD:src/x` читает любой файл репозитория | blob `'--batch'` и blob `'HEAD:src/x'` отклонены схемой | Ticket 05 |
| M3 | `src/main/ipc/epic.ts:407` (`readOnlyReason`, с `:403`) | в Silent mode (статус живёт в Workflow folder вне репозитория, ADR-0005) проверка репозитория снята: документ репозитория Project-а становится доступен для правки | layout, где репозиторий лежит внутри Workflow folder: README этого репозитория `readOnly` | Ticket 06 |
| M4 | `src/main/integrations/auth/tokens.ts:260` (`checkSignIn`) | `>= 500` → `> 500`: ответ 500 при повторной проверке того же token-а перестаёт быть временным, и `verifyTokenSignIn` (`:323`) стирает вход | 500 при `changed: false` оставляет вход | Ticket 07 |
| M5 | `src/shared/agent-turn/time.ts:49` (`waitedIn`) | «Waited for you» вызова считает ожидание другого вызова | `waitedIn` вызова `c1` с ожиданием `toolUseId: 'c2'` даёт 0 | Ticket 08 |
| M6 | `src/shared/agent-turn/model.ts:431` | без `!live` живой turn получает отметки тишины из пауз файла | `live: true`, journal без событий тишины, пауза больше 10 минут: отметок тишины нет | Ticket 08 |
| M7 | `src/main/vendors/codex/limits.ts:216` (`codexAccountPoll`) | без своего `codexHomes: async () => [folder]` опрос второго аккаунта Codex запускает app-server, даже когда папки аккаунта нет | папки аккаунта нет: `start` (stub) не вызван, ответ `null` | Ticket 09 |

## Отброшено

| № | Адрес | Почему |
|---|---|---|
| H3 | `src/main/workflow/main-ref.ts:190` (`resolveSource`) | Mutant «убрать `parseTicketBranch(...)`» по чтению убит существующим test-ом `test/contract/workflow-read-from-main.test.ts:242-258`. Там в проекте `local-green` статус меняется без commit-а (`ticket claim`), потом folder переходит на ветку `old/01` и test ждёт state `work`. С mutant-ом `resolveSource` читает локальную `main` (там `open`), а статус ветки Ticket-а читается только из commit-ов (`epic-status --json --ref`, `src/main/workflow/reader.ts:11-12`), так что test был бы красным. Прогон его не запускал: test-ы выбирались grep-ом по имени модуля, а этот файл импортирует `workflow/reader`, не `main-ref`. Ticket 03 не создан, номер оставлен пустым, чтобы номера остальных совпадали с отчётом прогона |

## Выжившие — LOW (только таблица)

Правило владельца: находки LOW Ticket-ами не становятся.

| Адрес | Что выживший mutant меняет и почему это LOW (по отчёту прогона) |
|---|---|
| `src/main/integrations/auth/tokens.ts:252` | ветка redirect (3xx): меняется только текст ошибки — ответ 3xx не `ok` и всё равно уходит в ошибку на `:260` |
| `src/main/integrations/auth/tokens.ts:55` | `colon <= 0` → `colon < 0` в `basicEmail`: недостижимо, секрет собирает `basicSecret` |
| `src/main/integrations/store.ts:140` | чужой URL тихо заменяется адресом из каталога, без ошибки |
| `src/main/work-track/service.ts:621` | ошибка теряется только ровно в момент начала периода |
| `src/shared/agent-turn/model.ts:273` | порог тишины вдвое меньше: test-а на паузу 5–10 минут нет |
| `src/main/vendors/codex/history.ts:348` | без папки Codex чтение старого turn-а запускает app-server |
| `src/main/vendors/account-folders.ts:179` | флаг `'wx'` → `'w'`: недостижимо, папка аккаунта всегда новая (`src/main/ipc/vendors.ts:189`, `createAccountFolder`) |

## Эквивалентные

По отчёту прогона код с этими mutant-ами ведёт себя так же, как без них; test для них не нужен. Orchestrator их не
перепроверял, кроме того что строки на месте.

| Адрес | Заметка |
|---|---|
| `src/shared/integrations/plugin-catalogue.ts:66` | — |
| `src/main/ipc/epic.ts:292` | — |
| `src/shared/ipc/epic-edit.ts:75` | — |
| `src/shared/agent-turn/time.ts:88` | — |
| `src/main/usage/transcript-index/protocol.ts:99` | влияет только на скорость |

## Заметки прогона

- `test/contract/results-list.test.ts`: 3 test-а watcher-а красные без всякого mutant-а (EXIT=1) на этом Mac. Скорее
  всего, это известное состояние fseventsd (служба macOS, через которую идут события файловой системы), а не дефект
  кода. Для `main-ref.ts` этот файл не использовался.
- `test/contract/epic-read.test.ts:502` один раз упал и прошёл при повторе (flaky test).
- Mutant `errorOf` в `protocol.ts` поймал только `test/contract/transcript-index-worker.test.ts`, который grep по
  имени модуля не находит. Та же слепая зона отбросила H3. Для остальных выживших Orchestrator поискал test-ы по
  именам функций и данным (`restartCheckParts`, `entrypoint: 'cli'`, `ENV_LEFT_BEHIND` и имена из него, `homes`,
  `epic.edit`, `readOnly`, `waitedIn`, `live: true`, `codexHomes`): других test-ов, которые их убили бы, нет.

## Волны

| Ticket | Файлы (Где в коде) | Migration | Волна |
|---|---|---|---|
| 01 | `src/main/agent/app-orchestrators.ts`, `src/main/agent/continuity.ts`, `test/contract/vendor-account-homes.test.ts` | no | 1 |
| 02 | `src/main/vendors/account-folders.ts`, `test/contract/vendor-account-folders.test.ts` | no | 1 |
| 04 | `src/main/usage/transcript-index/protocol.ts`, `test/contract/transcript-index-failed-reads.test.ts` | no | 1 |
| 05 | `src/shared/ipc/epic-edit.ts`, `src/main/ipc/epic-edit.ts`, `src/main/ipc/epic.ts`, `test/contract/epic-edit.test.ts` | no | 1 |
| 06 | `src/main/ipc/epic.ts`, `test/contract/epic-edit.test.ts` | no | 2 |
| 07 | `src/main/integrations/auth/tokens.ts`, `test/contract/integrations-token-auth.test.ts` | no | 1 |
| 08 | `src/shared/agent-turn/time.ts`, `src/shared/agent-turn/model.ts`, `test/unit/agent-turn-time.test.ts`, `test/unit/agent-turn-model.test.ts` | no | 1 |
| 09 | `src/main/vendors/codex/limits.ts`, `test/unit/codex-limits.test.ts` | no | 1 |

`Blocked by` нет ни у одного Ticket-а, миграций в проекте нет. Ticket 06 стоит во Волне 2 только потому, что его test
ложится в тот же файл, что и test Ticket-а 05 (`test/contract/epic-edit.test.ts`): так два PR не правят один файл
одновременно. Остальные Ticket-ы общих путей не имеют.
