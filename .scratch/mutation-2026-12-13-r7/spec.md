# Mutation testing 2026-12-13, седьмой Epic — test-ы, которые не замечают поломку кода

Status: ready-for-agent
Базовый коммит: `1d8ef591b`
Источник: mutation testing Orchestrator-а 2026-12-13, прогон 11 (12 файлов src/main, 58 mutant-ов); прошлые — Epic-и mutation-2026-12-13, -r2 … -r6.

Mutant — копия кода с одной намеренной поломкой (условие перевёрнуто, часть условия удалена, граница сдвинута).
Каждый mutant ставился отдельно, после него запускались test-ы того же модуля, потом изменение снималось через
`git checkout`. Если test-ы остаются зелёными, mutant «выжил»: код можно сломать так, и никакой test этого не заметит.
Эквивалентный mutant — тот, с которым код ведёт себя так же, как без него.

Итог прогона по его отчёту: 58 mutant-ов, 48 убиты, 10 выжили, эквивалентных нет. Находки выживших названы H1–H4
(HIGH), M1–M3 (MED) и L1–L3 (LOW).

Каждый Ticket этого Epic-а добавляет test, который убивает выживший mutant. Код меняется, только если новый test
покажет, что код и сейчас неверен. Находки HIGH и MED стали Ticket-ами, кроме H1 (см. «Отброшенные»). Находки LOW —
только таблица: по правилу владельца находки LOW Ticket-ами не становятся.

Прогон шёл на origin/main около 05:30 UTC 2026-12-13. Все `файл:строка` ниже Orchestrator перечитал (`sed -n`) на
`1d8ef591b` (origin/main на момент записи). Ни один файл кода из таблицы с 04:00 UTC 2026-12-13 не менялся (`git log`
по этим файлам пуст). Одна строка отчёта прогона сдвинута на единицу: у M2 условие `project.subscribers.size === 0`
стоит на `src/main/docs/watch.ts:1149`, а не на `:1148` (там проверка `subscribers.delete`); ниже везде `:1149`.
H2, H3, H4, M1–M3 по чтению подтвердились. H1 по чтению не воспроизводится и отброшена.

## Файлы

### Процесс main (прогон 11): 58 создано, 48 убито, 10 выжили, 0 эквивалентных

| Файл | создано / убито / выжило |
|---|---|
| `src/main/github/accounts.ts` | 6 / 6 / 0 |
| `src/main/harness/install.ts` | 5 / 5 / 0 |
| `src/main/mcp/canvas-server.ts` | 6 / 5 / 1 |
| `src/main/layout/archive.ts` | 5 / 5 / 0 |
| `src/main/ipc/update.ts` | 5 / 3 / 2 |
| `src/main/actions/launch.ts` | 6 / 6 / 0 |
| `src/main/projects/connect.ts` | 5 / 4 / 1 |
| `src/main/workflow/profile.ts` | 4 / 4 / 0 |
| `src/main/ipc/harness.ts` | 4 / 2 / 2 |
| `src/main/window.ts` | 4 / 3 / 1 |
| `src/main/docs/watch.ts` | 4 / 2 / 2 (только детерминированные test-ы, см. «Заметки прогона») |
| `src/main/flight-recorder/service.ts` | 4 / 3 / 1 |

## Выжившие — HIGH

| № | Адрес | Mutant и что теряет человек | Test, который его убивает | Куда |
|---|---|---|---|---|
| H1 | `src/main/projects/connect.ts:389` (`applyChoices`, с `:377`) | `account: null` убран, `github.account` из предложения Session-а остаётся в draft | — | отброшена: см. «Отброшенные» |
| H2 | `src/main/mcp/canvas-server.ts:276` (tool `hide_node`, с `:266`) | повторный `checked()` после ожидания Browser-ов убран (`id: checked().id` → `id: op.id`). Store сам `hide` не проверяет (`src/main/layout/store.ts:254`): Node, который человек убрал в архив, пока страницы Browser-ов отвечали про несохранённые правки, всё равно становится скрытым и после Restore из архива возвращается скрытым; agent при этом видит отказ | Node Session-а с Browser-ом; ответ Browser-ов (`setBrowserKeeper`) кладёт Node в архив, потом `hide_node` → отказ «archived», в Layout у Node `hidden: false`. Второй test: `CanvasLayout`, чей `get` после ожидания отдаёт Node с `locked: true` → отказ «locked», `apply` с `hide` не вызван | Ticket 01 |
| H3 | `src/main/ipc/harness.ts:138` (`accountHooksTrust`, с `:132`) | `every` → `some`: шаг «Approve the Harness hooks in Codex» считает hooks одобренными, когда их одобрил хотя бы один CODEX_HOME. Под вторым Codex account hooks Harness молча не работают, а шаг больше не спрашивает. Функция приватна, test-ов у неё нет | handler `harness.codexHooks`: default CODEX_HOME `approved`, два Codex account-а отвечают `approved` и `not-approved` → `trust` равно `not-approved` | Ticket 02 |
| H4 | `src/main/ipc/update.ts:392` (`appWaveBoundary`, с `:375`) | убрано `\|\| sharedAutopilot().running(project.id)`: Autopilot run, который только стартует (`starting`, `src/main/autopilot/run.ts:1364`) и ждёт, пока Orchestrator станет unattended (`:1412`), уже владеет Orchestrator-ом, но `isUnattended` ещё false. Wave boundary пишет этому Orchestrator-у «finish this Wave, start no new one», и Run молча останавливается после первой Wave. У `appWaveBoundary` нет test-ов | `projects()` из опций `WaveBoundary`, которые собрал `appUpdate()`: Orchestrator открыт и attended, Epic в работе, Autopilot `running` → Project-а в списке нет | Ticket 03 |

## Выжившие — MED

| № | Адрес | Mutant и что теряет человек | Test, который его убивает | Куда |
|---|---|---|---|---|
| M1 | `src/main/ipc/update.ts:124` (`UpdateService.restart`, с `:122`) | убрано `!this.options.enabled \|\|`: в копии, где Update выключен (dev-запуск, `src/main/update/stable-copy.ts:59`), `appUpdate()` всё равно строит `Restarts` (`:423`), и запрос окна `update.restart` (`src/shared/ipc/update.ts:221`) проходит, хотя UI кнопку прячет. Существующий test (`test/contract/update-restart.test.ts:805`) строит сервис без `restarts`, и отказ даёт `restarts === undefined` | `new UpdateService({ enabled: false, …, restarts: stub })` → `restart('now')` равно отказу «Update is off in this copy of worfy», `stub.restart` не вызван | Ticket 04 |
| M2 | `src/main/docs/watch.ts:1149` (`DocsHub.close`, с `:1146`) | `size === 0` → `<= 1`: watcher документов закрывается, когда у Project-а остаётся один подписчик. Второе окно перестаёт получать обновления документов (HANDOFF Node, список ADR) | два `open` одного Project-а с разными подписчиками, `close` одного → `hub.projects` всё ещё содержит Project, watcher не закрыт | Ticket 05 |
| M3 | `src/main/flight-recorder/service.ts:594` (`worked`, в `view`) | убрано `&& event.state !== 'open'`: Ticket, которого Run не трогал (в journal только статус `open`), читается как Ticket без PR — получает local verdict из marks-файла и git или строку потери в Run view | Silent mode, journal: Ticket alpha/01 `claimed`, beta/01 только `open`; оба marks-файла битые → warning называет только файл alpha | Ticket 06 |

## Выжившие — LOW (только таблица)

Правило владельца: находки LOW Ticket-ами не становятся.

| № | Адрес | Что выживший mutant меняет (по отчёту прогона) |
|---|---|---|
| L1 | `src/main/ipc/harness.ts:154` | убрано `!app.isPackaged`: упакованный app берёт bundle Harness из `WORFY_HARNESS_BUNDLE` |
| L2 | `src/main/window.ts:442` | `!== true` → `=== false`: когда Card pictures не установлены (`installedCardPictures()` пусто, ответ `undefined`), renderer страницы snapshot Card-а не закрывается принудительно; второй слой (`will-attach-webview`) такую страницу всё равно не пускает |
| L3 | `src/main/docs/watch.ts:262` | убран `leadsToRemote` для папки topic Product Session; `readTopic` и так отказывает каждому такому пути |

## Эквивалентные

Нет: прогон не нашёл эквивалентных mutant-ов.

## Отброшенные

| Находка | Почему |
|---|---|
| H1 `src/main/projects/connect.ts:389` | Посылка отчёта не воспроизводится. `applyChoices` вызывает только `draft` коннектора (`:566`), а его draft читает одна форма — `src/renderer/projects/ConnectProject.tsx`. Draft приходит в форму один раз (`startDraft`, `:228`, шаг `form` на `:242`; у шага `form` нет «Back»), и вместе с ним монтируется шаг account (`GithubAccount`, `:559`). Connect закрыт, пока шаг не ответил: `readingAccounts` начинается с `true` (`:196`), проверки на `:307` и `:336`. Любой ответ шага — список account-ов, «нет origin» или ошибка — вызывает `onChoose` (`src/renderer/projects/GithubAccount.tsx:104`), а `withGithubAccount` (`src/shared/ipc/projects.ts:522`) всегда пишет `github.account` заново. Пример отчёта «у папки нет origin» тоже перезаписывается: `githubChoice` даёт `{ account: null }` (`:516`). С mutant-ом человек ничего не теряет, поэтому Ticket-а нет |

## Заметки прогона

- Test-ы docs watcher-а на настоящей папке два раза упали на базовом прогоне без mutant-а, каждый раз другие:
  `test/contract/docs-watch-root.test.ts:169`, `test/contract/docs-watch-ignored.test.ts:86`, `test/contract/docs.test.ts`
  (`:298`, `:392`, `:422`), «two writes … quiet period», «sends docs.changed within a second». Причина по отчёту —
  fseventsd под нагрузкой на Mac прогона. Поэтому mutant-ы `src/main/docs/watch.ts` судились только детерминированными
  test-ами. Открытого Ticket-а про эти flaky test-ы нет; этот Epic его не заводит. Ticket 05 пишет test так, что он не
  зависит от событий файлов: только учёт `open`/`close` в `DocsHub`.
- Зависших test-ов не было. Test-ы `autopilot-*` и `getting-started-*` не запускались. Прогон занял 37 минут.

## Дубликаты

Открытые Ticket-ы (`Status: open`, `claimed`, `blocked` в `.scratch/*/issues/`) на `1d8ef591b` искали по путям выживших
mutant-ов и их test-файлов. Включены все Ticket-ы Epic-ов mutation-2026-12-13 … -r6 и worfy-polish.

| Находка | Вердикт | Где |
|---|---|---|
| H2, H3, H4, M1 … M3 | new | открытых Ticket-ов, которые меняют эти строки или дописывают эти test-ы, нет. Те же файлы называют: `worfy-accounts/09` (служебные процессы; черновик Profile в `src/main/projects/connect.ts`, это H1, она отброшена), `worfy-neutral/08` (blocked; язык Project-а в `src/main/projects/connect.ts`, номер строки там по старому коммиту `2af91b51`), `worfy-polish/47` (flaky e2e на Windows; ссылается на строки `idle` в `src/main/ipc/update.ts` по своему коммиту, не на строки этого Epic-а) |

## Волны

| Ticket | Файлы (Где в коде) | Migration | Волна |
|---|---|---|---|
| 01 | `src/main/mcp/canvas-server.ts`, `src/main/layout/store.ts`, `src/shared/layout/types.ts`, `test/contract/canvas-tools.test.ts` | no | 1 |
| 02 | `src/main/ipc/harness.ts`, `src/main/vendors/registry.ts`, `src/main/vendors/accounts-store.ts`, `src/main/vendors/harness-hooks.ts`, `test/contract/harness-changed.test.ts` | no | 1 |
| 03 | `src/main/ipc/update.ts`, `src/main/update/wave-boundary.ts`, `src/main/autopilot/run.ts`, `src/main/agent/orchestrator.ts`, `test/contract/update-wiring.test.ts` | no | 1 |
| 04 | `src/main/ipc/update.ts`, `test/contract/update-restart.test.ts` | no | 2 |
| 05 | `src/main/docs/watch.ts`, `src/main/ipc/docs.ts`, `test/contract/docs-hub-hold.test.ts` | no | 1 |
| 06 | `src/main/flight-recorder/service.ts`, `src/main/flight-recorder/local-verdicts.ts`, `test/contract/flight-recorder-service.test.ts` | no | 1 |

Ticket-ы 03 и 04 оба называют `src/main/ipc/update.ts` (у них разные test-файлы), поэтому 04 идёт во Волне 2. У остальных
общих файлов нет. `src/main/layout/store.ts`, `src/shared/layout/types.ts`, `src/main/vendors/registry.ts`,
`src/main/vendors/accounts-store.ts`, `src/main/vendors/harness-hooks.ts`, `src/main/update/wave-boundary.ts`,
`src/main/autopilot/run.ts`, `src/main/agent/orchestrator.ts`, `src/main/ipc/docs.ts` и
`src/main/flight-recorder/local-verdicts.ts` Ticket-ы только читают. `Blocked by` нет ни у одного Ticket-а, миграций
в проекте нет.
