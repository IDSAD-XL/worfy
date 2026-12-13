# Mutation testing 2026-12-13, четвёртый Epic — test-ы, которые не замечают поломку кода

Status: ready-for-agent
Базовый коммит: `7e9837745`
Источник: mutation testing Orchestrator-а 2026-12-13, прогоны 6 (12 файлов src/main и src/shared, 46 mutant-ов) и 7 (скрипты Harness, 50); прошлые — Epic-и mutation-2026-12-13, -r2, -r3.

Mutant — копия кода с одной намеренной поломкой (условие перевёрнуто, часть условия удалена, граница сдвинута).
Каждый mutant ставился отдельно, после него запускались test-ы того же модуля, потом изменение снималось через
`git checkout`. Если test-ы остаются зелёными, mutant «выжил»: код можно сломать так, и никакой test этого не заметит.
Эквивалентный mutant — тот, с которым код ведёт себя так же, как без него.

Итог двух прогонов по их отчётам: 96 mutant-ов, 56 убиты, 36 выжили, 4 эквивалентных. Находки выживших названы
сквозными номерами H1–H7 (HIGH) и M1–M19 (MED); номера общие для двух прогонов. К ним добавлена находка M20 из
кандидатов, которые нашли reviewer-ы Epic-а mutation-2026-12-13-r3 (раздел «Кандидаты из review Epic-а r3»).

Каждый Ticket этого Epic-а добавляет test, который убивает выживший mutant. Код меняется, только если новый test
покажет, что код и сейчас неверен. Находки HIGH и MED стали Ticket-ами. Находки LOW — только таблица: по правилу
владельца находки LOW Ticket-ами не становятся.

Все `файл:строка` ниже Orchestrator перечитал (`sed -n`) на `7e9837745` (origin/main на момент записи). Ни один файл
кода из таблиц между базами прогонов (`e7e49f82d` у прогона 6, `ea3ded4fe` у прогона 7) и `7e9837745` не менялся
(`git diff --stat` по этим файлам пуст), поэтому номера строк из отчётов прогонов совпадают с текущими.

Одна находка по чтению не подтвердилась и отброшена: M7 (раздел «Отброшенные»). Остальные 25 находок HIGH и MED
подтвердились.

## Файлы

### Процесс main и shared (прогон 6): 46 создано, 29 убито, 15 выжили, 2 эквивалентных

| Файл | создано / убито / выжило |
|---|---|
| `src/main/ipc/claude-home.ts` | 5 / 5 / 0 |
| `src/main/ipc/integrations.ts` | 5 / 3 / 2 |
| `src/main/ipc/autopilot.ts` | 4 / 2 / 2 |
| `src/main/mcp/app-server.ts` | 5 / 2 / 2 (+1 эквивалентный) |
| `src/main/projects/settings.ts` | 4 / 3 / 1 |
| `src/main/ipc/first-run.ts` | 2 / 1 / 1 |
| `src/main/agent/node-sessions.ts` | 4 / 4 / 0 |
| `src/main/ipc/stories.ts` | 3 / 1 / 2 |
| `src/shared/ipc/pr-inbox.ts` | 3 / 1 / 2 |
| `src/main/work-track/transcripts.ts` | 4 / 2 / 1 (+1 эквивалентный) |
| `src/main/assistant/duties/duties.ts` | 3 / 3 / 0 |
| `src/shared/vendors/claude/events.ts` | 4 / 2 / 2 |

Один из двух выживших `src/shared/ipc/pr-inbox.ts` (M7) на деле убит test-ом другого модуля, который прогон не
запускал (раздел «Отброшенные»): с ним у прогона 6 выживших 14, а не 15.

### Скрипты Harness (прогон 7): 50 создано, 27 убито, 21 выжили, 2 эквивалентных

| Файл | создано / убито / выжило (эквивалентных) |
|---|---|
| `harness/bin/preflight` | 6 / 2 / 4 |
| `harness/bin/profile` | 8 / 5 / 1 (2) |
| `harness/bin/story-check` | 6 / 1 / 5 |
| `harness/bin/evidence-check` | 6 / 4 / 2 |
| `harness/hooks/eval-env.cjs` | 3 / 3 / 0 |
| `harness/hooks/session-start.mjs` | 4 / 3 / 1 |
| `harness/bin/wave-brief` | 4 / 3 / 1 |
| `harness/bin/code-map` | 5 / 2 / 3 |
| `harness/bin/epic-board` | 3 / 0 / 3 |
| `harness/lib/profile-rules.cjs` | 3 / 2 / 1 |
| `harness/lib/pipeline.cjs` | 2 / 2 / 0 |

## Выжившие — HIGH

| № | Адрес | Mutant и что теряет человек | Test, который его убивает | Куда |
|---|---|---|---|---|
| H1 | `src/main/mcp/app-server.ts:805` (`schedule_propose`, с `:800`) | `redactSecrets(schedule.prompt)` → `schedule.prompt`: ответ агенту замаскирован, а предложение (`proposals.create`, `:807`) хранит prompt как есть; после Accept секрет оказывается в Schedule | `schedule_propose` с prompt, где есть строка вида token-а → у предложения в `proposals.list()` prompt без неё | Ticket 01 |
| H2 | `src/main/ipc/autopilot.ts:118` (handler `autopilotStart`, с `:115`) | `override === true` → `override !== false`: Start без «Start anyway» (поле не передано) проходит мимо Run того же Epic-а на другой Machine (`src/main/autopilot/run.ts:1372`) | `autopilotHandlers` со stub-ом `start`, вызов без `override` → `start` получил `override: false` | Ticket 02 |
| H3 | `src/main/projects/settings.ts:224` (`ensureProjectSettings`) | убрано `!existsSync(...)`: повторное добавление Project (`src/main/projects/store.ts:319`) перезаписывает `settings.json` значениями по умолчанию; свои action templates, humanReview и masking Project-а теряются | `store.add` папки, в `settings.json` которой свой template, ещё раз → template на месте | Ticket 03 |
| H4 | `src/main/work-track/transcripts.ts:696` (`olderCopies`, с `:683`) | `>` → `<` в выборе самой новой копии: из двух копий одного transcript-а читается старая; Work track и Limits ledger (`src/main/usage/other-projects.ts:144`) молча показывают устаревшие числа. Только когда transcript лежит в двух папках Claude Code | `olderCopies` над двумя копиями с mtime 1 и 2 → в ответе копия с mtime 1 | Ticket 04 |
| H5 | `harness/bin/preflight:583` (`checkMain`, с `:556`) | убрано `block(working on a stale main …)`: Session на устаревшем main получает GO | локальный main позади origin/main, работа на ветке main → `BLOCKED`, exit 1 | Ticket 05 |
| H6 | `harness/bin/preflight:668` (`checkAdr`, с `:661`) | убрано `block(duplicate ADR … on origin/main)`: дубликат номера ADR на базе в Full mode даёт GO; test-ом проверен только Silent mode | на origin/main лежат `0005-a.md` и `0005-b.md` → `BLOCKED` | Ticket 05 |
| H7 | `harness/bin/story-check:709` | из `privacyOptions` убрано `hostname`: имя этой машины в Code story проходит. Fixture `fake-hostname.cjs` загружен, но ни одна story имени хоста не содержит | строка story со stand-in именем хоста → exit 2, `personal data (host)` (правило `host`, `harness/lib/privacy.cjs:194`; отчёт прогона называл его `hostname`) | Ticket 06 |

## Выжившие — MED

| № | Адрес | Mutant и что теряет человек | Test, который его убивает | Куда |
|---|---|---|---|---|
| M1 | `src/main/ipc/integrations.ts:313` (`statusOf`, с `:312`) | `every` → `some`: stdio Integration с token-ом и секретной переменной показана signed-in, когда задан только один из двух секретов | bearer stdio, `secretEnv: ['A']`, задан только `access` → `needs-sign-in` | Ticket 08 |
| M2 | `src/main/ipc/integrations.ts:517` (handler `integrationsSetSecret`, с `:512`) | `\|\|` → `&&`: для stdio Integration с token-ом запускается HTTP проверка входа (`verifyTokenSignIn`), которой у stdio нет | `setSecret` части `access` у bearer stdio → проверка не вызвана | Ticket 08 |
| M3 | `src/main/mcp/app-server.ts:740` (`action_run`, с `:730`) | убрана проверка `ownProject`: действие выполняется для item-а Project-а, которого нет на этой Machine | `deps.projects` без Project-а item-а → `isError`, `closedList.act` не вызван | Ticket 07 |
| M4 | `src/main/ipc/first-run.ts:404` (handler `firstRunStartup`, с `:392`) | убрано `!mark.failing.includes(check.id)`: first-run screen открывается на каждом старте из-за fail, который человек уже закрыл | mark `failing: ['harness']`, check `harness` в fail → `show: false` | Ticket 09 |
| M5 | `src/main/ipc/stories.ts:178` (`worktreeOf`, с `:174`) | точное совпадение строки → `block.includes(...)`: story ветки `feat` читает код из worktree ветки `feat-2` | porcelain, где `feat-2` стоит раньше `feat` → путь worktree-а `feat` | Ticket 10 |
| M6 | `src/shared/ipc/pr-inbox.ts:249` (`repoSchema`) | regex теряет `^`: drafts и Send принимают repo `x/owner/name` | вход с repo `a/b/c` отклонён | Ticket 11 |
| M8 | `src/shared/vendors/claude/events.ts:397` (`mapResult`, с `:374`) | убрано `\|\| m.terminal_reason === 'aborted_tools'`: Stop во время работы tool-а показан как ошибка, а не как прерванный turn | `result` с `terminal_reason: 'aborted_tools'` → `interrupted: true` | Ticket 12 |
| M9 | `harness/bin/preflight:733` (`checkMigrations`, с `:695`) | `brMax >= next` → `brMax > next`: нет предупреждения, когда ветка уже взяла ровно следующий номер migration | локальный journal idx 2, ветка idx 3 → `! migration number 0003 taken in …` | Ticket 05 |
| M10 | `harness/bin/profile:225` (`workspaceOf`, с `:211`) | записи registry без `profile` пропускаются: папка gate-only репозитория становится workspace, и profile выбирается неверно | запись без profile внутри общей папки → exit 3 | Ticket 14 |
| M11 | `harness/bin/story-check:724` | `if (result.code > code && code !== 1)` теряет `result.code > code`: красная story перед зелёной в одном вызове → exit 0 | `story-check red.md ok.md` → exit 2 | Ticket 06 |
| M12 | `harness/bin/story-check:616` (`defaultAnchor`, с `:604`) | `(inHead \|\| !inside)` → `inHead`: story вне work tree (Silent mode, `--repo`) при HEAD на вершине main проверяется против main, а не head PR | `--repo` и detached HEAD на вершине main → exit 1 | Ticket 06 |
| M13 | `harness/bin/story-check:506` (`compare`, с `:495`) | цикл только до `want.length`: блок кода в story длиннее своего диапазона проходит | диапазон 3–4, блок из 3 строк → «the block has 3 lines» | Ticket 06 |
| M14 | `harness/bin/evidence-check:841` (`--changed`, с `:832`) | убрано `st !== "T"` (смена типа файл ↔ symlink): такой файл не проверяется на личные данные | symlink в корне tickets заменён файлом с домашним путём → finding | Ticket 15 |
| M15 | `harness/bin/code-map:180` (`stale`, с `:169`) | убрано `s.folder === "."`: корневая секция карты никогда не устаревает | `put` для `.`, commit файла где угодно → `stale` печатает `.` | Ticket 16 |
| M16 | `harness/bin/code-map:172` | секция без строки `commit:` не попадает в список устаревших; поведение не проверено test-ом | карта с `## src` без commit → `src` в выводе | Ticket 16 |
| M17 | `harness/bin/epic-board:197`, `:229`, `:55` | у epic-board нет ни одного test-а логики; три mutant-а выжили: blocker с опечаткой в номере считается done (Ticket «ready», `:197`), Epic с одним done Ticket-ом показан `closed` (`:229`), влитые ветки получают метки (`:55`) | fixture epic-status и проверки HTML страницы | Ticket 17 |
| M18 | `harness/lib/profile-rules.cjs:56` | убран запрет переноса строки в `workflow.ci_check` | profile с `"ci_check":"a\nb"` → exit 1 | Ticket 14 |
| M19 | `harness/bin/tests/profile.test.sh:12`–`:61` (не mutant) | два случая test-а читают настоящий registry Harness-а машины, на которой идут (имена «live …»); на Mac владельца они красные | случаи идут над своим fixture registry и проходят на любой машине | Ticket 14 |
| M20 | `src/main/agent/orchestrator.ts:960` (`relaunch`, с `:952`) | убрано `entry.kept = null`: очередь человека, которую отложил Start now, остаётся в `entry.kept` после того, как attended relaunch её отдал. Следующий give-back (через relaunch или `attendInPlace`, `:454`) приносит те же сообщения ещё раз, уже отправленные или удалённые человеком | Start now с сообщением в очереди, Run кончается без turn-а и task-ов (give-back через relaunch), человек удаляет сообщение, второй Run → очередь Session после второго give-back пуста | Ticket 13 |

H2: схема канала (`src/shared/ipc/autopilot.ts:234`) делает `override` необязательным, поэтому вызов без поля
возможен, и с mutant-ом он становится «Start anyway».

M20: по чтению кода повторное появление очереди достижимо. `relaunch` (`:952`) переносит `entry.kept` в очередь
новой attended Session (`:959`–`:961`). Без `:960` поле остаётся заполненным. Следующий Run уходит в unattended
(`:426` или `takeNow`, `:564`); unattended relaunch `kept` не трогает. Give-back этого Run-а — `relaunch` с
`ATTENDED` (`:406`, `:479`, `:999`) или `attendInPlace` (`:454`) — снова кладёт те же сообщения в очередь.
Существующий test (`test/contract/autopilot-background.test.ts:1009`) проходит другой путь: первый give-back там идёт
через `attendInPlace`, где `kept` снимается на `:456`, поэтому mutant на `:960` он не видит.

## Выжившие — LOW (только таблица)

Правило владельца: находки LOW Ticket-ами не становятся.

| Адрес | Что выживший mutant меняет (по отчёту прогона) |
|---|---|
| `src/main/ipc/autopilot.ts:270` | `> 0` → `>= 0` в проверке числа Linked machines |
| `src/main/ipc/stories.ts:374` | граница размера файла Ticket-а (`TICKET_SIZE_MAX`) |
| `src/shared/vendors/claude/events.ts:377` | `> 0` → `>= 0` в длине `errors` |
| `harness/bin/preflight:789` | выбор `block` или `warn` по `--epic`, когда epic-status недоступен |
| `harness/bin/story-check:646` | граница ключевой строки внутри фрагмента |
| `harness/bin/evidence-check:710` | symlink, который ведёт за пределы репозитория |
| `harness/hooks/session-start.mjs:201` | условие `inject && active` |
| `harness/bin/wave-brief:323` | готовность Ticket-а с blocker-ом, которого нет в Epic-е |
| `harness/bin/code-map:217` | regex заголовка описания (`#{1,2}`) |

## Эквивалентные

| Адрес | Что известно |
|---|---|
| `src/main/mcp/app-server.ts:479` | проверка режима в `act`; `action_run` раньше уже отказывает по режиму предложения |
| `src/main/work-track/transcripts.ts:675` | фильтр `ownFolders` |
| `harness/bin/profile:205` | `realpathSync` пути checkout-а |
| `harness/bin/profile` (строка в отчёте не названа) | `in_worktree` без `!workspace` |

## Отброшенные

| Находка | Почему |
|---|---|
| M7 `src/shared/ipc/pr-inbox.ts:214` (`prInbox.markSeen`, `'write'` → `'read'`) | не воспроизводится по чтению. `test/unit/link-access.test.ts` собирает все каналы `src/shared/ipc/*.ts` (`:38`), держит `prInbox.markSeen` в списке `write` (`:540`) и сверяет списки целиком (`:606`, `:610`): с mutant-ом канал попадает в `read`, и этот test красный. Прогон 6 запускал только test-ы модуля PR inbox |

## Кандидаты из review Epic-а r3

| Кандидат | Вердикт |
|---|---|
| `src/main/agent/orchestrator.ts:960` — убрано `entry.kept = null` (выжил против `test/contract/autopilot-background.test.ts`) | подтверждён по чтению: MED M20, Ticket 13 |
| `harness/hooks/guard.mjs:270` — mutant `/^-[a-zA-Z]+f/`: `git clean -f` и `git clean -fd` не проверены test-ами | уже покрыт Epic-ом mutation-2026-12-13-r3, Ticket 06; здесь не повторяется |

## Заметки прогона

- `test/contract/first-run-checks.test.ts` и ещё пять test-ов first-run зависали больше чем на 4–10 минут, когда шли
  вместе; прогон запускал их только блоками через `-t`. Ticket 09 запускает свой test так же.
- `test/contract/claude-home-registry.test.ts:600` красный и без mutant-а (flaky test watcher-а: fseventsd).
- У `harness/bin/epic-board` нет своего test-файла: его запускают только `harness/bin/tests/silent-mode.test.sh:130`
  и `harness/bin/tests/harness-home.test.sh`, и логику страницы они не проверяют. Ticket 17 заводит
  `harness/bin/tests/epic-board.test.sh`; shell test-ы находятся по маске `harness/{bin,hooks}/tests/*.test.sh`
  (`test/harness-scripts-suite.ts:1`), так что новый файл идёт в CI сам.

## Дубликаты

Открытые Ticket-ы (`Status: open`, `claimed`, `blocked` в `.scratch/*/issues/`) на main искали по путям выживших
mutant-ов и их test-файлов.

| Находка | Вердикт | Где |
|---|---|---|
| H1 … H7, M1 … M6, M8 … M20 | new | открытых Ticket-ов, которые меняют эти строки, нет. Те же test-файлы называют: `mutation-2026-12-13-r3/07` (`src/main/agent/orchestrator.ts:959` и `test/contract/autopilot-background.test.ts` — другой mutant, тот же файл, что у Ticket-а 13), `worfy-neutral/08` (blocked, меняет `harness/bin/profile`, `profile.test.sh`, `preflight.test.sh`), `mutation-2026-12-13/07` (уже влит в `7e9837745`, `integrations-token-auth.test.ts`), Ticket-ы приёмки владельцем (`worfy-integrations/11`, `worfy-code-stories/17`, `worfy-auth-check/10`), разбор `worfy-auth-check/06` и flaky test `worfy-polish/47`; они на эти файлы ссылаются или меняют другие их части |

Ticket 13 и `mutation-2026-12-13-r3/07` дописывают test-ы в один файл: кто влит вторым, делает rebase.

## Волны

| Ticket | Файлы (Где в коде) | Migration | Волна |
|---|---|---|---|
| 01 | `src/main/mcp/app-server.ts`, `test/unit/assistant-schedule-tools.test.ts` | no | 1 |
| 02 | `src/main/ipc/autopilot.ts`, `src/main/autopilot/run.ts`, `test/contract/autopilot.test.ts` | no | 1 |
| 03 | `src/main/projects/settings.ts`, `src/main/projects/store.ts`, `test/unit/project-store.test.ts` | no | 1 |
| 04 | `src/main/work-track/transcripts.ts`, `test/contract/work-track-transcripts.test.ts` | no | 1 |
| 05 | `harness/bin/preflight`, `harness/bin/tests/preflight.test.sh` | no | 1 |
| 06 | `harness/bin/story-check`, `harness/bin/tests/story-check.test.sh` | no | 1 |
| 07 | `src/main/mcp/app-server.ts`, `test/contract/worfy-app-tools.test.ts` | no | 2 |
| 08 | `src/main/ipc/integrations.ts`, `src/main/integrations/auth/tokens.ts`, `test/contract/integrations-token-auth.test.ts` | no | 1 |
| 09 | `src/main/ipc/first-run.ts`, `test/contract/first-run-checks.test.ts` | no | 1 |
| 10 | `src/main/ipc/stories.ts`, `test/contract/stories-handler.test.ts` | no | 1 |
| 11 | `src/shared/ipc/pr-inbox.ts`, `test/contract/pr-inbox-send.test.ts` | no | 1 |
| 12 | `src/shared/vendors/claude/events.ts`, `test/unit/claude-events.test.ts` | no | 1 |
| 13 | `src/main/agent/orchestrator.ts`, `test/contract/autopilot-background.test.ts` | no | 1 |
| 14 | `harness/bin/profile`, `harness/lib/profile-rules.cjs`, `harness/bin/tests/profile.test.sh` | no | 1 |
| 15 | `harness/bin/evidence-check`, `harness/bin/tests/evidence-check.test.sh` | no | 1 |
| 16 | `harness/bin/code-map`, `harness/bin/tests/code-map.test.sh` | no | 1 |
| 17 | `harness/bin/epic-board`, `harness/bin/tests/epic-board.test.sh` | no | 1 |

Общие пути: `src/main/mcp/app-server.ts` у Ticket-ов 01 и 07 — Ticket 07 во Волне 2. Других общих файлов (ни кода, ни
test-ов) у Ticket-ов нет. `Blocked by` нет ни у одного Ticket-а, миграций в проекте нет.

Ticket-ы 05, 06, 14, 15, 16 и 17 проверяют скрипты Harness: для них, кроме `ci-ok`, должен быть зелёным CI job
Windows harness-scripts.
