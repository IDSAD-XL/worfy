# Mutation testing 2026-12-13, десятый Epic — test-ы main и shared, которые не замечают поломку кода

Status: ready-for-agent
Базовый коммит: `2f3568507`
Источник: mutation testing Orchestrator-а 2026-12-13, прогоны 12 (src/main, 61 mutant) и 13 (src/shared, 78 mutant-ов); прошлые — Epic-и mutation-2026-12-13 … -r9.

Mutant — копия кода с одной намеренной поломкой (условие перевёрнуто, часть условия удалена, граница сдвинута).
Каждый mutant ставился отдельно, после него запускались test-ы, которые импортируют этот файл, потом изменение
снималось. Если test-ы остаются зелёными, mutant «выжил»: код можно сломать так, и никакой test этого не заметит.
Эквивалентный mutant — тот, с которым код ведёт себя так же, как без него.

Итог прогонов по их отчётам:

- прогон 12 (12 файлов `src/main`): 61 mutant, 46 убиты, 14 выжили, 1 эквивалентный;
- прогон 13 (13 файлов `src/shared`): 78 mutant-ов, 63 убиты, 12 выжили, 3 эквивалентных.

Номера находок в двух отчётах совпадают (H1, M1 …), поэтому здесь, в карте и в Ticket-ах у них префикс прогона:
S12-H1 … S12-M5 — прогон 12, S13-H1 … S13-M3 — прогон 13. Находки LOW в отчётах без номеров; ниже они названы
S12-L1 … S12-L7 и S13-L1 … S13-L8.

Каждый Ticket этого Epic-а добавляет test, который убивает выживший mutant. Код меняется, только если новый test
покажет, что код и сейчас неверен. HIGH и MED стали Ticket-ами, кроме S12-M1: по чтению кода она не воспроизводится
и ушла в таблицу LOW (причина — в разделе «Отброшенные и перенесённые»). Находки LOW — только таблица: по правилу
владельца находки LOW Ticket-ами не становятся.

Прогоны шли на origin/main `d65af22ef`. Все `файл:строка` ниже Orchestrator перечитал (`sed -n`) на `2f3568507`
(origin/main на момент записи). Ни один из 25 файлов прогонов с `d65af22ef` не менялся (`git log d65af22ef..origin/main`
по этим файлам пуст), поэтому строки отчётов совпали все.

## Файлы

### Процесс main (прогон 12): 61 создано, 46 убито, 14 выжили, 1 эквивалентный

| Файл | создано / убито / выжило / эквивалентных |
|---|---|
| `src/main/agent/auto-approve/shell.ts` | 5 / 4 / 1 / 0 |
| `src/main/first-run/checks.ts` | 5 / 5 / 0 / 0 |
| `src/main/vendors/codex/session.ts` | 5 / 2 / 3 / 0 |
| `src/main/schedules/run.ts` | 6 / 5 / 1 / 0 |
| `src/main/vendors/claude/options.ts` | 5 / 3 / 2 / 0 |
| `src/main/notify.ts` | 5 / 4 / 1 / 0 |
| `src/main/github/inbox.ts` | 5 / 1 / 4 / 0 |
| `src/main/workflow/reader.ts` | 5 / 3 / 2 / 0 |
| `src/main/agent/continuity.ts` | 5 / 5 / 0 / 0 |
| `src/main/images/protocol.ts` | 5 / 5 / 0 / 0 |
| `src/main/browser/cdp.ts` | 5 / 5 / 0 / 0 |
| `src/main/terminal/pty.ts` | 5 / 4 / 0 / 1 |

### Общий код main и renderer (прогон 13): 78 создано, 63 убито, 12 выжили, 3 эквивалентных

| Файл | создано / убито / выжило / эквивалентных |
|---|---|
| `src/shared/agent/continue-plan.ts` | 6 / 6 / 0 / 0 |
| `src/shared/flight-recorder/spans.ts` | 6 / 4 / 2 / 0 |
| `src/shared/flight-recorder/from-transcript.ts` | 6 / 3 / 2 / 1 |
| `src/shared/settings/app-settings.ts` | 6 / 6 / 0 / 0 |
| `src/shared/masking/dumps.ts` | 6 / 6 / 0 / 0 |
| `src/shared/ipc/claude-home.ts` | 6 / 2 / 4 / 0 |
| `src/shared/flight-recorder/from-journal.ts` | 6 / 5 / 0 / 1 |
| `src/shared/agent/limits.ts` | 6 / 5 / 1 / 0 |
| `src/shared/agent-turn/model.ts` | 6 / 5 / 1 / 0 |
| `src/shared/autopilot/cycle.ts` | 6 / 6 / 0 / 0 |
| `src/shared/usage/ledger.ts` | 6 / 6 / 0 / 0 |
| `src/shared/schedules/recurrence.ts` | 6 / 6 / 0 / 0 |
| `src/shared/masking/detectors.ts` | 6 / 3 / 2 / 1 |

## Выжившие — HIGH

| № | Адрес | Mutant и что теряет человек | Test, который его убивает | Куда |
|---|---|---|---|---|
| S13-H1 | `src/shared/masking/detectors.ts:97` (`plausibleSecret`, с `:94`) | `value.length >= 4` → `value.length >= 8`: пароль или секрет из 4–7 знаков в присваивании (`DB_PASSWORD=hunter2`) уходит модели без маски. Все test-ы Masking остались зелёными: самый короткий пароль в них — 9 знаков (`DB_PWD=Hunter42x`, `test/unit/masking-engine.test.ts:213`) | `test/unit/masking-engine.test.ts`: `mask('DB_PASSWORD=hunter2', secrets)` равно `'DB_PASSWORD=‹PASSWORD_1›'`, и `mask('DB_PASSWORD=abcd', secrets)` равно `'DB_PASSWORD=‹PASSWORD_1›'` | Ticket 01 |
| S12-H1 | `src/main/vendors/claude/options.ts:665` (`eachGuard`, с `:659`) | убрано `if (!decision.allow) return decision`: решает ответ последнего guard-а. Запись Session без человека (запуск по расписанию) в Claude memory memory guard (`:964`) отказывает, а push guard (`:967`, он последний) потом разрешает, и запись проходит | `test/unit/agent-options.test.ts`: `sessionOptions` с `memoryGuard: { folders: ['/m'], home: null, attended: () => false }` и `pushGuard: async () => ({ allow: true })`; PreToolUse hook на `{ tool_name: 'Write', tool_input: { file_path: '/m/x.md', content: '' }, cwd: '/w' }` → `hookSpecificOutput.permissionDecision === 'deny'` (с mutant-ом ответ `{}`, то есть запись разрешена) | Ticket 02 |
| S12-H2 | `src/main/vendors/codex/session.ts:605` (`steer`, с `:599`) | `if (this.activeTurn !== turn) return false` → `return true`: сообщение, отправленное в момент, когда ход Codex заканчивается, теряется молча — `turn/steer` отказан, новый ход (`deliver`, `:540`) не стартует, ни notice, ни ошибки | `test/contract/codex-session.test.ts`: fake app-server отказывает `turn/steer` после того, как `turn/completed` хода turn_1 дошёл до Session; сообщение «Mind the tests» во время turn_1 → один запрос `turn/start` с этим текстом (с mutant-ом его нет) | Ticket 03 |

## Выжившие — MED

Порядок строк — порядок Ticket-ов.

| № | Адрес | Mutant и что теряет человек | Test, который его убивает | Куда |
|---|---|---|---|---|
| S13-M1 | `src/shared/masking/detectors.ts:231` (`secretType`, с `:226`; `environment` — `:247`) | `return environment && upper.endsWith('_KEY') ? 'SECRET' : null` → `return null`: строка окружения с любым `*_KEY`, кроме API/ACCESS/PRIVATE… KEY (`ALGOLIA_KEY=…`), уходит модели без маски, если значение не совпадает ни с одним известным форматом ключа. Ни в одном test-е нет такой строки | `test/unit/masking-engine.test.ts`: `mask('ALGOLIA_KEY=fake-algolia-value', secrets)` равно `'ALGOLIA_KEY=‹SECRET_1›'`, а `mask('cache_key = "fake-algolia-value"', secrets)` не меняет текст | Ticket 01 |
| S12-M2 | `src/main/vendors/claude/options.ts:1019` (цикл Integration-ов с `:1018`; `off` — `:979`) | убрано `!off.includes(integration.name)`: Integration, которую человек выключил для этой Session, всё равно ей дана. Policy tier SDK server не режет (комментарий `:1016`) | `test/unit/agent-options.test.ts`: `sessionOptions(input({ integrations: [{ name: 'slack', server }], mcpOff: ['slack'] }))` → `options.mcpServers?.slack` равно `undefined` | Ticket 02 |
| S13-M2 | `src/shared/ipc/claude-home.ts:557` (`claudeHomeAgentTurn`, с `:553`) | метка доступа `'local'` → `'project', 'read'`: Linked machine с доступом только на чтение может звать `claudeHome.agentTurn`. Эта Machine тогда стартует короткий `codex app-server` для Session Codex и шлёт по link целые модели хода — spec Epic-а worfy-agent-turn это намеренно не включил (комментарий над каналом, `:547`–`:552`). Ни link-access, ни claude-home-registry, ни agent-turn-read не покраснели | `test/contract/link-access.test.ts`, test «still refuses the `desktop` and `local` channels» (`:495`): вызов `claudeHome.agentTurn` с `{ projectRoot, sessionId, turn: { at: 0 } }` от A к B отказан `notOpen('claudeHome.agentTurn')`, handler не запускался | Ticket 04 |
| S13-M3 | `src/shared/flight-recorder/spans.ts:454` | `raws.filter((item, index) => item.until > item.start \|\| index === raws.length - 1)` → `raws.filter((item) => item.until > item.start)`: последняя Stage Ticket-а, в которую он вошёл в самом конце своего отрезка, отбрасывается. Пример: остановленный Run обрезан по последнему событию Ticket-а, и это событие перевело Ticket в новую Stage. Строка Flight Recorder тогда кончается прежней Stage с отметкой ok, и Ticket path называет прежнюю Stage `current` | `test/unit/ticket-path.test.ts`: `ticketPath({ ticket: 'e/01', events: [claimed('10:00'), prOpened('10:30')], pipeline: DEFAULT_PIPELINE, now: T('10:30') })` — последняя Stage в `stages`/`attempts` не `'implementing'` (с mutant-ом — `'implementing'`); запасной путь — `stageRowOfTicket(…).current` Run-а. Отчёт писал `ticketPath(…).current`, но у `TicketPath` (`src/shared/flight-recorder/ticket-path.ts:110`) поля `current` нет — оно у `StageRow` (`:131`) | Ticket 05 |
| S12-M3 | `src/main/github/inbox.ts:958` (`rowOf`, с `:956`) | убран фильтр автора `viewer` у `fresh`: PR inbox считает свои же комментарии новыми (`newSinceSeen`) | `test/contract/pr-inbox.test.ts`: `rowOf(pull с одним комментарием от 'me' позже seenAt, false, 'me', seenAt).newSinceSeen` равно 0 (с mutant-ом 1) | Ticket 06 |
| S12-M4 | `src/main/github/inbox.ts:981` | `unresolvedThreads` считает все thread-ы: строка inbox и текст следующего шага показывают «N open threads» и для уже resolved thread-ов | там же: `rowOf(pull с thread-ами [{ isResolved: true }, { isResolved: false }], false, null, null).unresolvedThreads` равно 1 (с mutant-ом 2) | Ticket 06 |
| S12-M5 | `src/main/github/inbox.ts:999` (`remoteRepos`, с `:994`) | убрано `remote.host !== 'github.com'`: Project с origin на GitLab или GitHub Enterprise получает term `repo:owner/name` в поиске по github.com. Такой поиск может найти чужой репозиторий с тем же именем или уронить весь поиск inbox | там же: `remoteRepos(['/a'], git stub с ответом 'https://gitlab.com/o/r.git' и exit 0)` равно `[]` (с mutant-ом `['o/r']`) | Ticket 06 |

## Выжившие — LOW (только таблица)

Правило владельца: находки LOW Ticket-ами не становятся. Номера S12-L*, S13-L* дал этот spec; в отчётах их нет.
S12-M1 стоит здесь со своим номером отчёта: почему — в разделе «Отброшенные и перенесённые».

| № | Адрес | Что выживший mutant меняет (по отчёту прогона) |
|---|---|---|
| S12-M1 | `src/main/vendors/codex/session.ts:373` | убрано `&& !notification.params.willRetry`: ошибка `usageLimitExceeded` с `willRetry: true` дала бы `limit_reached`. Codex такую ошибку не повторяет никогда, поэтому с `willRetry: true` она не приходит |
| S12-L1 | `src/main/agent/auto-approve/shell.ts:1100` | `network` только для `fetch`, не для `pull`: `git pull \| sh` больше не помечен как запуск скачанного. Его ловит другой слой: `sh`, читающий stdin, пишет неизвестную цель, и команда всё равно не одобряется сама |
| S12-L2 | `src/main/vendors/codex/session.ts:700` | `turnEnded` всегда очищает `activeTurn`: разница только если старый ход кончается после старта нового. Ходы одного thread-а идут по очереди, события других thread-ов отсекает `:686` |
| S12-L3 | `src/main/schedules/run.ts:688` | согласие удаляется и тогда, когда alias ведёт к той же Model: к этому моменту согласие и так не держится (другой fingerprint), экран в обоих случаях показывает «Needs Accept» |
| S12-L4 | `src/main/notify.ts:426` | `'agent'` больше не особый: заметка, которая ждёт агента, как и раньше, никому не уходит — разве что Linked machine буквально зовут «agent» |
| S12-L5 | `src/main/github/inbox.ts:863` | результат поиска вне репозиториев Project-а больше не отсекается: запрос поиска уже ограничен term-ом `repo:` на каждый репозиторий (`:123`) |
| S12-L6 | `src/main/workflow/reader.ts:351` | issueKey принимает префикс не из цифр: настоящие имена файлов Ticket-ов не совпадают (ключи `NaN:`), кроме странных вроде `0x1-a.md` |
| S12-L7 | `src/main/workflow/reader.ts:216` | пакетный ответ epic-status не той длины больше не отвергается: встроенный script отвечает одной записью на ref; только сломанный script заставил бы чтение веток упасть вместо чтения по одной ветке |
| S13-L1 | `src/shared/flight-recorder/spans.ts:188` | `Math.max(start, now)` → `now`: важно, только если часы показывают время раньше начала живого span-а; `span()` такой span не рисует в обоих случаях |
| S13-L2 | `src/shared/flight-recorder/from-transcript.ts:142` | убран пропуск `isSidechain` в wavePromptTimes: важно, только если запись Subagent-а в файле Orchestrator-а содержит ровно текст команды Wave рядом со временем старта Wave |
| S13-L3 | `src/shared/flight-recorder/from-transcript.ts:444` | убрана проверка `stretch.end !== null`: важно только при втором tool_result на один вызов Agent, а Claude Code пишет один результат на вызов |
| S13-L4 | `src/shared/ipc/claude-home.ts:438` | patchedSubagents отдаёт `files: []` вместо null для patch на чужой базе: проверка версии `since` в пути push и так не даёт patch на другой базе |
| S13-L5 | `src/shared/ipc/claude-home.ts:283` | убрано `.max(HIDE_SUBAGENTS_MAX)`: store всё равно хранит только последние HIDDEN_PER_SESSION записей (`src/main/claude-home/hidden-subagents.ts:36`) |
| S13-L6 | `src/shared/ipc/claude-home.ts:151` | убран предел 16 MB на размер чтения transcript-а: окно worfy всегда просит 4 MB, чтение ограничено размером файла |
| S13-L7 | `src/shared/agent/limits.ts:269` | `value >= 0` → `value > 0` в clean(): доля 0 % читается как неизвестная, полоска показывает слово состояния, а не «0%». Gate-ы считают неизвестное и 0 % одинаково (go) |
| S13-L8 | `src/shared/agent-turn/model.ts:471` | `journal.since <= turn.start` → `<`: важно только для хода, который начался в ту же миллисекунду, что и первая строка журнала состояния |

## Эквивалентные

| Адрес | Почему поведение то же |
|---|---|
| `src/main/terminal/pty.ts:541` | убрано `\|\| !audience.subscribers.has(owner)`: owner всегда подписчик. `leave()` отдаёт владение другому подписчику (`:996`–`:998`), `touch()` ставит только подписанных клиентов; единственное удаление на `:559` идёт для терминала, который не запущен, и следующий старт ставит owner (`:565`) |
| `src/shared/flight-recorder/from-transcript.ts:120` | убрана проверка префикса `<task-notification>`: обычный prompt из очереди становится записью пользователя, но его события (текст, notice) take() не берёт, а ходы начинаются от userText(raw), не от этой записи |
| `src/shared/flight-recorder/from-journal.ts:435` | убран выход по `reason !== 'start-now'`: каждая другая строка `tasks-killed` пишется после `run-stopped` (`src/main/autopilot/run.ts:3875`, затем `:3976`, `:4021`, `:4127`), поэтому в `inRun` не попадает |
| `src/shared/masking/detectors.ts:124` | `digit > 9` → `digit >= 9` в luhn: удвоенная цифра чётная и никогда не равна 9 |

## Отброшенные и перенесённые

- **S12-M1 перенесена в LOW.** Отчёт сам ставит условие: находка важна, только если Codex шлёт `usageLimitExceeded`
  с `willRetry: true`. Код этого репозитория такого не подтверждает. Протокол (`src/main/vendors/codex/protocol/ts/v2/ErrorNotification.ts:6`)
  даёт `willRetry` любой ошибке. Чтение исходников Codex, записанное в `.scratch/worfy-multi-vendor/issues/03-codex-limits.md:49`–`:51`,
  говорит обратное: для этой ошибки `retry_delay` возвращает `None` («Повторов нет»), клиент получает её с
  `willRetry: false`. Все fixture-ы test-ов с `usageLimitExceeded` тоже идут с `willRetry: false`. Mutant меняет
  поведение только для сообщения, которого Codex не шлёт, поэтому это LOW.
- Отброшенных нет: остальные находки HIGH и MED по чтению на `2f3568507` подтвердились.

## Заметки прогонов

- Прогон 12, базовый запуск: каждый test-файл, импортирующий эти файлы, прогнан по разу; все зелёные, кроме
  `test/contract/getting-started-state.test.ts` (импортирует `checks.ts`): он упёрся в предел 5 минут и в прогоны
  `checks.ts` не вошёл. Пропущены на этом Mac (не считались): workflow-watch-links (7 skipped, file watcher),
  terminal-windows и contract terminal-git-bash-close (только Windows). Вспомогательные файлы и stub-ы
  (claude-process-stub, autopilot-faults-setup, terminal-harness, terminal-fake-pty) — не test-файлы. Около 3 часов;
  самые медленные: workflow-reader ~2 мин, harness-install ~75 s, terminal-ai-suggest ~55 s.
- Прогон 13, базовый запуск: все импортирующие test-файлы зелёные поодиночке (60 файлов для коротких списков, 161 —
  для app-settings, limits и claude-home); ни один не подошёл к 5 минутам (дольше всех ~20 s); отказов file watcher
  (fseventsd) нет. Около 75 минут.
- У `detectors.ts` нет прямого test-а: его судили test-ы Masking engine, который его импортирует
  (`test/unit/masking-engine.test.ts`, `test/contract/masking-engine.test.ts`); для S13-H1 и S13-M1 прогнаны ещё
  masking-input, masking-send, masking-store, masking-history и masking-link — все зелёные.
- `test/contract/ledger-before-09.ts` импортирует ledger.ts, spans.ts и from-journal.ts, но это helper, не `*.test.ts`;
  не запускался.
- Метод обоих прогонов: один test-файл на запуск, самый близкий первым; mutant убит на первом красном файле, выживший
  прогнан против всех файлов, которые импортируют модуль.
- Группировка: один Ticket на модуль и один test-файл. Test-ы `rowOf` и `remoteRepos` (S12-M3, M4, M5) живут в
  одном файле `test/contract/pr-inbox.test.ts`, поэтому Ticket 06 один. `rowOf` экспортирован, test может звать его
  прямо.

## Дубликаты

Открытые Ticket-ы (`Status: open`, `claimed`, `blocked` в `.scratch/*/issues/`) на `2f3568507` искали по путям
выживших mutant-ов и их test-файлов.

| Находка | Вердикт | Где |
|---|---|---|
| S12-M3, M4, M5 | new | `mutation-2026-12-13-r5/04` (open) тоже дописывает test-ы в `test/contract/pr-inbox.test.ts`, но про другие mutant-ы (`src/main/ipc/pr-inbox.ts`); строки `inbox.ts:958`, `:981`, `:999` он не трогает. Оба Ticket-а добавляют новые блоки в один файл: второй, кто приземляется, делает rebase |
| S12-H1, S12-M2 | new | `worfy-accounts/08` и `worfy-accounts/09` (open) называют `src/main/vendors/claude/options.ts`, но про окружение запуска (`:709`), не про `eachGuard` и Integration-ы |
| S12-H2 | new | `worfy-accounts/08` (open) называет `src/main/vendors/codex/session.ts:999` (окружение процесса), не `steer` |
| S13-H1, M1, M2, M3 | new | открытых Ticket-ов, которые меняют эти строки или дописывают эти test-ы, нет |

## Волны

| Ticket | Файлы (Где в коде) | Migration | Волна |
|---|---|---|---|
| 01 | `src/shared/masking/detectors.ts`, `src/shared/masking/engine.ts`, `test/unit/masking-engine.test.ts` | no | 1 |
| 02 | `src/main/vendors/claude/options.ts`, `src/main/agent/memory-guard.ts`, `test/unit/agent-options.test.ts` | no | 1 |
| 03 | `src/main/vendors/codex/session.ts`, `test/contract/codex-session.test.ts`, `test/fixtures/codex-scripts/steer.jsonl`, `test/fixtures/codex-app-server/fake-app-server.mjs` | no | 1 |
| 04 | `src/shared/ipc/claude-home.ts`, `test/contract/link-access.test.ts` | no | 1 |
| 05 | `src/shared/flight-recorder/spans.ts`, `src/shared/flight-recorder/ticket-path.ts`, `test/unit/ticket-path.test.ts` | no | 1 |
| 06 | `src/main/github/inbox.ts`, `test/contract/pr-inbox.test.ts` | no | 1 |

Общих файлов (ни кода, ни test-ов) у Ticket-ов нет, поэтому все шесть — во Волне 1. `src/shared/masking/engine.ts`,
`src/main/agent/memory-guard.ts`, `src/shared/flight-recorder/ticket-path.ts` и `test/fixtures/codex-scripts/steer.jsonl`
Ticket-ы только читают. `Blocked by` нет ни у одного Ticket-а, миграций в проекте нет.
