# Mutation testing 2026-12-13, пятый Epic — test-ы, которые не замечают поломку кода

Status: ready-for-agent
Базовый коммит: `33e8393fb`
Источник: mutation testing Orchestrator-а 2026-12-13, прогон 8 (12 файлов src/main, 60 mutant-ов); прошлые — Epic-и mutation-2026-12-13, -r2, -r3, -r4.

Mutant — копия кода с одной намеренной поломкой (условие перевёрнуто, часть условия удалена, граница сдвинута).
Каждый mutant ставился отдельно, после него запускались test-ы того же модуля, потом изменение снималось через
`git checkout`. Если test-ы остаются зелёными, mutant «выжил»: код можно сломать так, и никакой test этого не заметит.
Эквивалентный mutant — тот, с которым код ведёт себя так же, как без него.

Итог прогона по его отчёту: 60 mutant-ов, 50 убиты, 9 выжили, 1 эквивалентный. Находки выживших названы H1 (HIGH),
M1–M7 (MED) и L1 (LOW).

Каждый Ticket этого Epic-а добавляет test, который убивает выживший mutant. Код меняется, только если новый test
покажет, что код и сейчас неверен. Находки HIGH и MED стали Ticket-ами. Находка LOW — только таблица: по правилу
владельца находки LOW Ticket-ами не становятся.

Прогон шёл на базе `4d1ebd880`. Все `файл:строка` ниже Orchestrator перечитал (`sed -n`) на `33e8393fb` (origin/main на
момент записи). Ни один файл кода из таблицы между `4d1ebd880` и `33e8393fb` не менялся (`git diff --stat` по этим
файлам пуст), поэтому номера строк из отчёта прогона совпадают с текущими. Все девять находок по чтению
подтвердились; отброшенных нет.

## Файлы

### Процесс main (прогон 8): 60 создано, 50 убито, 9 выжили, 1 эквивалентный

| Файл | создано / убито / выжило (эквивалентных) |
|---|---|
| `src/main/agent/auto-approve/policy.ts` | 5 / 5 / 0 |
| `src/main/agent/auto-approve/run-approval.ts` | 5 / 5 / 0 |
| `src/main/ipc/profile-edit.ts` | 5 / 4 / 1 |
| `src/main/ipc/agent.ts` | 6 / 5 / 0 (1) |
| `src/main/autopilot/journal.ts` | 5 / 4 / 1 |
| `src/main/flight-recorder/transcripts.ts` | 5 / 4 / 1 |
| `src/main/agent/session-settings.ts` | 5 / 5 / 0 (только test-ы группы A, см. «Заметки прогона») |
| `src/main/vendors/codex/mcp.ts` | 5 / 4 / 1 |
| `src/main/harness/codex-install.ts` | 5 / 3 / 2 |
| `src/main/ipc/pr-inbox.ts` | 4 / 2 / 2 |
| `src/main/ipc/projects.ts` | 5 / 4 / 1 |
| `src/main/images/stores.ts` | 5 / 5 / 0 |

## Выжившие — HIGH

| № | Адрес | Mutant и что теряет человек | Test, который его убивает | Куда |
|---|---|---|---|---|
| H1 | `src/main/autopilot/journal.ts:203` (`reopenRun`, с `:197`) | `if (text !== '' && !text.endsWith('\n'))` → `if (false)`: app убили посреди записи строки journal-а, Run после перезапуска продолжается в том же файле (`src/main/ipc/autopilot.ts:252`), и его первая новая строка приклеивается к оборванной. Обе строки нечитаемы, состояние Run-а после перезапуска молча неверное | файл journal-а кончается на `{"at":…` без `\n`, потом `reopenRun` и `append` → новая строка читается `parseJournal` как событие | Ticket 01 |

## Выжившие — MED

| № | Адрес | Mutant и что теряет человек | Test, который его убивает | Куда |
|---|---|---|---|---|
| M1 | `src/main/ipc/profile-edit.ts:337` (handler `profileEditMove`, с `:330`) | из списка папок убрана текущая Workflow folder (`[checked, folder]`): перенос Silent → Full проходит, пока Session работает в Workflow folder вне корня Project-а, и файлы уезжают у неё из-под рук | Project в Silent mode, Session `busy` с cwd внутри его Workflow folder, перенос в Full → `refused` | Ticket 02 |
| M2 | `src/main/ipc/projects.ts:269` (`addWithAccounts`, с `:256`) | `if (!remote) store.select(id)` → `store.select(id)`: Linked machine добавляет Project с Vendor accounts и переключает активный Project этой Machine | `projects.add` от Linked machine с `vendorAccounts` → `activeId` в `projects.json` прежний | Ticket 03 |
| M3 | `src/main/ipc/pr-inbox.ts:70` (`repoFolders`, с `:68`) | `layout.repos.length > 0` → `>= 0`: Harness не называет репозиториев (Project из одного repo), PR inbox и Send ответов читают пустой список repo; inbox пуст без ошибки | layout с `repos: []` → `repoFolders(root)` равно `[root]` | Ticket 04 |
| M4 | `src/main/ipc/pr-inbox.ts:128` (подписка на `healthReports` в `sharedPrInbox`, с `:109`) | `signInFailed === true` → `!== true`: после повторной проверки Health check Project с ошибкой входа не обновляется, остальные обновляются зря | событие `healthReports` → `prInbox.changed` только для Project-а с `signInFailed: true` | Ticket 04 |
| M5 | `src/main/harness/codex-install.ts:151` (`withCodexHome`, с `:149`) | убрано сравнение без учёта регистра на win32: при `Codex_Home` в окружении остаются два написания, и Harness может встать в папку не того account-а. У `withCodexHome` нет ни одного test-а | `withCodexHome({ Codex_Home: 'a' }, 'b', 'win32')` → ключа `Codex_Home` нет, `CODEX_HOME` равно `'b'` | Ticket 05 |
| M6 | `src/main/harness/codex-install.ts:438` (`ownPlan`, с `:425`) | `if (foreign.length > 0)` → `if (false)`: зависимость Harness из чужого marketplace ставится через `codex plugin add` вместо понятного отказа | зависимость `x@other` в bundled manifest → `CodexStepError` с шагом `dependency add`, ни одной команды codex | Ticket 05 |
| M7 | `src/main/vendors/codex/mcp.ts:219` (`codexIntegrationRow`, с `:206`) | убрано `&& own.attended`: unattended Codex Session (Autopilot) показывает «Sign in» у OAuth Integration, хотя человека за ней нет | `codexIntegrationRow(failed, 'L', 'err', { oauth: true, attended: false, … }).actions` → `['reconnect']` | Ticket 06 |

M2: схема канала (`src/shared/ipc/projects.ts:100`) принимает `vendorAccounts` от любого вызывающего, так что
Linked machine может передать поле, и путь с mutant-ом достижим.

M3 и M4: `repoFolders` (`:68`) не экспортирован, а подписка на `healthReports` (`:126`–`:130`) живёт внутри
`sharedPrInbox` (`:109`). Ни `test/contract/pr-inbox.test.ts`, ни `test/contract/pr-inbox-send.test.ts` их не вызывают:
оба собирают `PrInbox` сами. Ticket 04 описывает, как до них дотянуться.

## Выжившие — LOW (только таблица)

Правило владельца: находки LOW Ticket-ами не становятся.

| № | Адрес | Что выживший mutant меняет (по отчёту прогона) |
|---|---|---|
| L1 | `src/main/flight-recorder/transcripts.ts:488` | убрано `!merged.has(session)`: Session, transcript которой лежит в двух папках Claude Code, берёт время prompt-ов из второй папки, а строки — из первой |

## Эквивалентные

| Адрес | Что известно |
|---|---|
| `src/main/ipc/agent.ts:364` (handler `agentAttach`) | проверка `insideProjects` всё равно выполнялась в `.map` и бросала ошибку. Настоящий mutant этой проверки убит `test/contract/link-access.test.ts:839` |

## Заметки прогона

- Test-ы группы B для `src/main/agent/session-settings.ts` вместе зависли больше чем на 10 минут: autopilot-wait,
  autopilot-limits, autopilot-limits-switch, autopilot-background, autopilot-retry, getting-started-*,
  acceptance-linked, actions-owner-check, schedule-*, claude-home-link-root, claude-mcp-pickup. Какой файл виснет,
  прогон не сузил. В выводе было «could not apply d9b64a2... two». Поэтому `session-settings.ts` проверен только
  test-ами группы A: 5 из 5 mutant-ов убиты, но против группы B mutant-ы не запускались.
- Базовый прогон `test/contract/profile-edit.test.ts`, `test/contract/profile-move.test.ts` и
  `test/contract/claude-mcp-allow.test.ts` (без mutant-а) один раз упал на одном test-е и прошёл при повторе —
  возможно, flaky test. Ticket 02 дописывает test в `profile-move.test.ts`: если базовый прогон исполнителя красный без
  mutant-а, он повторяет его один раз и записывает оба результата.

## Дубликаты

Открытые Ticket-ы (`Status: open`, `claimed`, `blocked` в `.scratch/*/issues/`) на `33e8393fb` искали по путям
выживших mutant-ов и их test-файлов, в том числе все открытые Ticket-ы Epic-ов mutation-2026-12-13-r3 и -r4.

| Находка | Вердикт | Где |
|---|---|---|
| H1, M1 … M7 | new | открытых Ticket-ов, которые меняют эти строки, нет. Те же test-файлы называют: `mutation-2026-12-13-r2/03` (дописывает test-ы `refresh` из `src/main/github/inbox.ts` в `test/contract/pr-inbox.test.ts`, тот же файл, что у Ticket-а 04), `mutation-2026-12-13-r3/05` (`run.sealed` в `test/contract/autopilot-faults-restart.test.ts`, этим Epic-ом не трогается), разбор `worfy-auth-check/06` и приёмка `worfy-auth-check/10` (ссылаются на `pr-inbox.test.ts`), приёмка `worfy-integrations/11` (ссылается на `src/main/vendors/codex/mcp.ts`), quarantine `worfy-dev-speed/09` (blocked; упоминает `src/main/autopilot/journal.ts` в разборе flaky test-а) |

Ticket 04 и `mutation-2026-12-13-r2/03` дописывают test-ы в один файл: кто влит вторым, делает rebase.

## Волны

| Ticket | Файлы (Где в коде) | Migration | Волна |
|---|---|---|---|
| 01 | `src/main/autopilot/journal.ts`, `src/main/ipc/autopilot.ts`, `src/shared/autopilot/journal.ts`, `test/contract/autopilot-journal.test.ts` | no | 1 |
| 02 | `src/main/ipc/profile-edit.ts`, `test/contract/profile-move.test.ts` | no | 1 |
| 03 | `src/main/ipc/projects.ts`, `src/shared/ipc/projects.ts`, `test/contract/projects.test.ts` | no | 1 |
| 04 | `src/main/ipc/pr-inbox.ts`, `src/main/workflow/folder.ts`, `src/main/projects/store.ts`, `src/main/first-run/health-reports.ts`, `test/contract/pr-inbox.test.ts` | no | 1 |
| 05 | `src/main/harness/codex-install.ts`, `src/main/harness/install.ts`, `test/contract/harness-codex-install.test.ts` | no | 1 |
| 06 | `src/main/vendors/codex/mcp.ts`, `test/unit/codex-mcp-row.test.ts` | no | 1 |

Общих файлов (ни кода, ни test-ов) у Ticket-ов нет: все шесть идут в Волне 1. `src/main/ipc/autopilot.ts`,
`src/shared/autopilot/journal.ts`, `src/shared/ipc/projects.ts`, `src/main/workflow/folder.ts`,
`src/main/projects/store.ts`, `src/main/first-run/health-reports.ts` и `src/main/harness/install.ts` Ticket-ы 01, 03, 04
и 05 только читают. `Blocked by` нет ни у
одного Ticket-а, миграций в проекте нет.
