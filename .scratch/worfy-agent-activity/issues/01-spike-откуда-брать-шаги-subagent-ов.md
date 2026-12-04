# 01 — Spike: откуда брать шаги Subagent-ов — поток Session, `task_progress` или хвост файла transcript-а

Type: spike
Status: done 2026-12-04T19:28Z
PR: #2607
Blocked by: —
Source: [spec.md](../spec.md), «Ticket-ы», 1; «Решено советником» («Источник шагов», «Codex»); «Решения по
реализации» («Строка Subagent-а на Canvas»); «Риски» (шаги background Subagent-ов, Codex); «Волны», Wave 1;
[записка для Orchestrator-а](../../../docs/product/affectui/для-orchestrator-а-worfy-agent-activity.md), «Spike, Ticket 1»

Кто: агент. Глубина ревью — `medium`.

**Цена.** Проверка на настоящем Claude Code зовёт модель, и каждый запуск стоит денег. Brief называет предел цены и
модель (по умолчанию самая дешёвая, которая запускает Subagent-а); цена каждого запуска — в «Итог».

## Что происходит

- От ответа spike-а зависит половина плана: Ticket-ы 04 и 05 строят строку и шаги Subagent-а из источника, который
  выберет этот Ticket.
- Шаги foreground Subagent-ов Claude Code приходят в поток Session с `parentToolUseId` (поле событий —
  `src/shared/agent/events.ts`). Приходят ли так же шаги background Subagent-ов, не проверено.
- Claude Code шлёт `system/task_progress` (разбор — `src/shared/vendors/claude/events.ts`, `case 'task_progress'`). Что
  в нём есть, кроме имени последнего tool, не проверено.
- Запасной путь — хвост файла transcript-а раз в 5 с, как Product Session читает своих агентов
  (`src/renderer/session/agent-tails.ts`, `TAIL_READ_MS`).
- Subagent-ов Codex worfy читает из threads Codex (`src/main/vendors/codex/subagents.ts`; `docs/features/sessions.md`,
  раздел о Subagent-ах Codex). Шагов Subagent-ов Codex в потоке Session нет.

## Что строить

1. Скрипт в `scripts/spikes/subagent-steps/` рядом с `scripts/spikes/compaction/`: запуск руками, вне CI, на версии SDK
   из `package.json`.
2. Ответ на три вопроса для трёх случаев — foreground Subagent Claude Code, background Subagent Claude Code,
   Subagent Codex:
   1. приходят ли шаги в поток Session с `parentToolUseId`;
   2. что даёт `task_progress`: имя tool, аргумент, время;
   3. нужен ли хвост файла transcript-а, и какой у него путь и задержка.
3. Для Codex — сначала по типам протокола (`src/main/vendors/codex/protocol/ts/v2/SubAgentActivityKind.ts`) и
   нынешнему reader-у threads; настоящий Codex — только если brief его разрешает.
4. Итог — выбор источника для каждого случая в «Итог» этого Ticket-а: ответ, команда, вывод (без личных данных), цена.
   Если источника для Subagent-а Codex нет — так и записать: у него остаётся статус, как сейчас.
5. Если итог расходится с записанным решением о потоке событий Session (ADR в `docs/adr/`), Ticket называет это в
   «Итог»; Amendment оформляет Orchestrator по правилам ADR, implementer ADR не правит.

## Где в коде

- `scripts/spikes/subagent-steps/` — новая папка, скрипт spike-а
- `scripts/spikes/compaction/` — образец скрипта spike-а
- `src/shared/agent/events.ts` — события Session, поле `parentToolUseId`
- `src/shared/vendors/claude/events.ts` — разбор сообщений SDK, `task_progress`
- `src/renderer/session/agent-tails.ts` — хвост файла transcript-а агентов Product Session
- `src/main/claude-home/subagents.ts` и `src/shared/transcript/subagents.ts` — Subagent-ы Claude Code из файлов
- `src/main/vendors/codex/subagents.ts` — Subagent-ы Codex из threads

## Готово, когда

- [ ] Скрипт spike-а лежит в `scripts/spikes/subagent-steps/` и запускается руками; в CI его нет.
  - evidence: commit pass · worfy-agent-activity/01: spike script for where Subagent steps come from · - - · f6143ce277a3836dd9dd7842544bcedbb0b2c742
  - evidence: review pass · PR #2607 · - - · a2dca07a770c78c9e7b47b6d0b26671e2a2632e8
- [ ] «Итог» отвечает на три вопроса для foreground и background Subagent-а Claude Code и для Subagent-а Codex, с
      выводом запуска и ценой каждого запуска.
  - evidence: commit pass · worfy-agent-activity/01: result of the live run and the source of steps per case · - - · b2aa25332722261dc7135dc73dea5cda74239c79
  - evidence: commit pass · worfy-agent-activity/01: a step starts at tool_use, not at the late local_bash task_started · - - · e5598fdbbc18a09e1b87c5cd68d49ef9a6a0bf30
  - evidence: review pass · PR #2607 · - - · a2dca07a770c78c9e7b47b6d0b26671e2a2632e8
- [ ] «Итог» называет источник шагов для каждого случая, который возьмут Ticket-ы 04 и 05.
  - evidence: commit pass · worfy-agent-activity/01: result of the live run and the source of steps per case · - - · b2aa25332722261dc7135dc73dea5cda74239c79
  - evidence: commit pass · worfy-agent-activity/01: a step starts at tool_use, not at the late local_bash task_started · - - · e5598fdbbc18a09e1b87c5cd68d49ef9a6a0bf30
  - evidence: review pass · PR #2607 · - - · a2dca07a770c78c9e7b47b6d0b26671e2a2632e8
- [ ] `pnpm lint`, `pnpm typecheck`, `pnpm test` — exit 0; `ci-ok` зелёный на head PR.
  - evidence: test-run pass · `pnpm lint && pnpm typecheck` exit 0 · mac - · f6143ce277a3836dd9dd7842544bcedbb0b2c742
  - evidence: ci-check pass · https://github.com/IDSAD-XL/worfy/actions/runs/47394091257/job/145266540292 · ci - · a2dca07a770c78c9e7b47b6d0b26671e2a2632e8

## Итог

Работа разделена на две части (правило владельца: агент не запускает настоящий Claude Code и не тратит токены).
Implementer написал скрипт и разобрал типы. Скрипт запустил Orchestrator 2026-12-04 на ветке этого Ticket-а: exit 0,
0,0048 $ за три случая. Вывод запуска — в разделах по случаям ниже, сокращён.

**Выбор источника шагов для Ticket-ов 04 и 05:**

| Случай | Источник шагов | Строка статуса |
|---|---|---|
| foreground Subagent Claude Code | поток Session: `tool_use` и `tool_result` с `parentToolUseId` = id вызова Agent | `task_progress`: `last_tool_name`, `usage.tool_uses`, `usage.duration_ms` |
| background Subagent Claude Code | то же — поток Session; шаги идут и после `result` хода | то же |
| Session, которую worfy не держит (терминал, Session до перезапуска worfy) | хвост файла `subagents/agent-<agent-id>.jsonl`, как сейчас (`TAIL_READ_MS`) | из файла |
| Subagent Codex | notification-ы app-server-а той же Session с `threadId` Subagent-а | из item-ов этих notification-ов |

`summary` у `task_progress` (option `agentProgressSummaries`) не брать: он стоит вызова модели, приходит через ~30 с и
отстаёт от работы Subagent-а.

Основа — SDK `@anthropic-ai/claude-agent-sdk` 0.3.332 из `package.json` (Claude Code — бинарник пакета
`@anthropic-ai/claude-agent-sdk-darwin-arm64` 0.3.332), его `sdk.d.ts` и `sdk-tools.d.ts`; разбор worfy в
`src/shared/vendors/claude/events.ts`; типы протокола Codex `src/main/vendors/codex/protocol/ts/v2/` и запись живого
Codex 0.166.0 `test/fixtures/codex-messages/subagent.jsonl` (её снял владелец 2026-11-03 скриптом
`scripts/codex-capture.mjs`; настоящий Codex этот Ticket не запускал).

### Скрипт

`scripts/spikes/subagent-steps/probe.ts` — по образцу `scripts/spikes/compaction/probe.ts`. Electron запускает `.ts`
напрямую. Вход — логин пользователя, как у spike-а compaction: переменные родительской Session (`ANTHROPIC_*`,
`CLAUDE_CODE_*`, токены GitHub) вычищены. Session идёт без настроек пользователя (`settingSources: []`), без plugin-ов,
MCP-серверов, connector-ов claude.ai, auto-memory и thinking; у каждого случая — новая временная папка. В CI скрипта
нет: он не входит ни в один test и ни в один workflow.

Одна команда прогоняет три случая, по Session на каждый. Subagent в каждом делает три вызова Bash `sleep N && echo
step-K`, по одному на ответ, чтобы файл transcript-а успевали прочитать между шагами:

- `foreground` — `run_in_background: false`, `sleep 3`;
- `background` — agent definition с `background: true` и `run_in_background: true`, `sleep 3`; скрипт ждёт
  task-notification и ход, который она начала;
- `summaries` — foreground, `sleep 15` (около 45 с), с option SDK `agentProgressSummaries`: только так у
  `task_progress` есть поле `summary`.

На каждый случай скрипт печатает:

- поток: вызов Agent, каждый шаг Subagent-а (`tool_use` и `tool_result` с `parent_tool_use_id`) со временем прихода,
  есть ли текст Subagent-а, все `tool_progress`;
- задачи: форму (поля и типы, без текста) каждого `task_started`, `task_progress`, `task_updated`, `task_notification`;
  у `task_progress` ещё `last_tool_name`, `usage` и `summary`;
- файлы `subagents/agent-*.jsonl` (опрос раз в 200 мс): путь от `<claude-home>`, есть ли `.meta.json`, сколько раз и когда
  файл рос, совпадает ли `task_id` с id Subagent-а из имени файла; у каждого `tool_use` в файле — задержка от
  `timestamp` строки и от прихода того же вызова в поток;
- цену (`total_cost_usd` последнего result-сообщения) и `modelUsage`.

Промптов, входа и вывода tool-ов в выводе нет. Id Session и Subagent-а заменены на `<session-id>` и `<agent-id>`, папка
Project-а — на `<project-dir>`, домашняя папка — на `~`, личные слова — `scripts/spikes/personal-scrub.mjs`.

### Команда запуска

Из корня репозитория этой ветки (после `pnpm install --frozen-lockfile`):

```
pnpm exec electron scripts/spikes/subagent-steps/probe.ts --model claude-haiku-5-5 --max-turns 6 --max-budget 0.25
```

Предел цены — `maxBudgetUsd` 0,25 $ на случай, не больше 0,75 $ за команду. SDK сверяет предел между вызовами модели,
так что последний вызов может немного его превысить. Ожидаемая цена — около 0,01–0,03 $ на случай: прогоны spike-а
compaction с Subagent-ом на haiku стоили 0,005–0,01 $. Время — 3–5 минут. JSON идёт в stdout и в
`$TMPDIR/worfy-subagent-steps/<время>/summary.json`. Claude Code оставляет транскрипты трёх Session в
`<claude-home>/projects/`; их список — `transcripts_created`.

### Запуск и цена

Orchestrator, 2026-12-04, ветка этого Ticket-а (commit `3cac9c504`), команда выше: exit 0. SDK 0.3.332, модель
`claude-haiku-5-5`, опрос файлов раз в 200 мс. Проверка личных данных вывода — 0 находок. Цена — `total_cost_usd`
последнего result-сообщения каждой Session:

| Случай | Что | Цена, $ |
|---|---|---|
| `foreground` | 3 шага Bash `sleep 3` | 0,0021 |
| `background` | 3 шага Bash `sleep 3`, ход кончился до первого шага | 0,0015 |
| `summaries` | 3 шага Bash `sleep 15`, `agentProgressSummaries` | 0,0013 |
| **Всего** | | **0,0048** |

Время ниже — миллисекунды от начала случая, из `timeline` вывода.

### Что говорят типы: Claude Code, общее

- `SDKAssistantMessage.parent_tool_use_id` (`sdk.d.ts:4002`): «non-null when the message was produced inside a subagent
  started by that tool_use».
- Option `forwardSubagentText` (`sdk.d.ts:2014`): без него Claude Code шлёт от Subagent-а только блоки `tool_use` и
  `tool_result`; с ним — ещё текст и thinking. worfy его не ставит (`src/main/vendors/claude/options.ts`). Для шагов этого
  хватает: шаг — это вызов tool.
- У tool Agent по умолчанию — background: «Agents run in the background by default» (`AgentInput.run_in_background`,
  `sdk-tools.d.ts:791`). В этой версии background Subagent — обычный случай, а не редкий. Это поднимает вес вопроса о
  background.
- `SDKTaskProgressMessage` (`sdk.d.ts:6885`): `task_id`, `run_id?`, `tool_use_id?`, `description`, `subagent_type?`,
  `usage { total_tokens, tool_uses, duration_ms }`, `last_tool_name?`, `summary?`. **Аргумента tool нет. Времени
  шага нет**: есть только `usage.duration_ms` всей задачи и число вызовов `usage.tool_uses`. `summary` — строка о том,
  что делает Subagent. Она есть только с option `agentProgressSummaries` (`sdk.d.ts:2266`): Claude Code примерно раз в
  30 с ответвляет разговор Subagent-а, и каждый раз это вызов модели. Summary может задержаться до 5 минут, и это не
  признак жизни.
- `SDKToolProgressMessage` (`sdk.d.ts:7004`): `tool_use_id`, `tool_name`, `parent_tool_use_id`, `elapsed_time_seconds`,
  `task_id?`, `heartbeat?`, `subagent_type?` — сколько секунд идёт вызов tool, в том числе у Subagent-а. worfy это
  сообщение не разбирает: `sdkMessageToEvents` даёт `unknown`.
- `SDKTaskStartedMessage` (`sdk.d.ts:6917`): `is_backgrounded`, `spawn_depth`, `parent_task_id`, `task_type`, `prompt`.
  `SDKTaskUpdatedMessage.patch` (`sdk.d.ts:6965`): `status`, `end_time`, `error`, `is_backgrounded`.
- worfy сейчас превращает `task_progress` в `task_activity` с одним `taskId`
  (`src/shared/vendors/claude/events.ts:317`). `last_tool_name`, `usage` и `summary` теряются.

### Foreground Subagent Claude Code

1. **Шаги в потоке — да.** Все три `tool_use:Bash` и три `tool_result` пришли с `parent_tool_use_id`, равным id вызова
   Agent (`parent_is_agent_call: true`). Первым с тем же parent пришёл `user/text` — задание Subagent-а. Своего текста
   Subagent в поток не прислал (`forwardSubagentText` выключен):

   ```
   6867 assistant [tool_use:Agent]        6877 system/task_started (local_agent, is_backgrounded false)
   8029 system/task_progress              8039 assistant parent=agent-call [tool_use:Bash]
   11326 system/task_started (local_bash) 11335 system/task_notification   11339 user parent=agent-call [tool_result]
   12443 system/task_progress             12446 assistant parent=agent-call [tool_use:Bash]
   …                                      20605 system/task_updated {status: completed}, task_notification
   21589 result/success
   ```
2. **`task_progress`** приходит по одному на шаг, за 2–10 мс до его `tool_use`, и не приходит, пока идёт сам вызов.
   Поля — как в типе, без `summary`: `last_tool_name: "Bash"`, `usage {total_tokens: 3013, tool_uses: 1, duration_ms:
   1154}` → `{3171, 2, 5571}` → `{3329, 3, 9782}`. Аргумента tool нет. **Начало шага — `tool_use` с `parentToolUseId`,
   конец — `tool_result` с ним же.**
   Новое против типов: вызов Bash Subagent-а становится задачей — `task_started` с `task_type: local_bash`,
   `owned_by_subagent: true`, `parent_task_id`, и `task_notification` в конце вызова. Но `task_started` приходит примерно
   через 3 с после начала вызова, а не в начале: `tool_use` в 8039 мс — `task_started` в 11326 мс, за 9 мс до своей
   `task_notification`; в случае `summaries` — 3870 и 7280 мс. Все вызовы запуска шли не меньше 3 с, поэтому приходит ли
   `task_started` у вызова короче ~3 с, запуск не показал. Началом шага `task_started` не годится.
3. **Хвост файла не нужен.** Файл `projects/<project-dir>/<session-id>/subagents/agent-<agent-id>.jsonl` (от
   `<claude-home>`) и `.meta.json` рядом есть; файл рос 8 раз, по разу на запись. Каждый `tool_use` в нём появился через
   242–310 мс после прихода в поток (опрос 200 мс входит в эту цифру). `task_id` задачи Subagent-а равен id Subagent-а
   из имени файла.

Источник: поток Session — `tool_use`/`tool_result` с `parentToolUseId`; `task_progress` — счётчики строки.

### Background Subagent Claude Code

Типы этого не решали: ни описание `parent_tool_use_id`, ни `forwardSubagentText` не делят Subagent-ов на foreground и
background. Ответ дал запуск.

1. **Шаги в потоке — да, и после `result` хода.** Ход кончился через 3,4 с, до первого шага Subagent-а. Все три шага
   пришли потом, пока Session ждала ввода, с тем же `parent_tool_use_id`. Итоговый текст Subagent-а тоже пришёл в поток
   (`assistant` с parent, блок `text`), хотя `forwardSubagentText` выключен:

   ```
   2513 assistant [tool_use:Agent]   2524 background_tasks_changed (1)   2526 task_started (local_agent, is_backgrounded true)
   2535 user [tool_result]           3440 assistant [text]               3445 result/success
   3758 assistant parent=agent-call [tool_use:Bash]   3760 system/task_progress
   7096 task_started (local_bash)    7103 task_notification              7105 user parent=agent-call [tool_result]
   …                                 16341 assistant parent=agent-call [text]
   16359 task_updated {completed}, task_notification, background_tasks_changed (0)
   16372 system/init                 17520 result/success  (ход, который начала task-notification)
   ```
2. **`task_progress`** — как у foreground: по одному на шаг, в той же миллисекунде, что `tool_use` (здесь иногда после
   него); `usage {3011, 1, 1240}` → `{3169, 2, 5831}` → `{3323, 3, 9933}`, `last_tool_name: "Bash"`. У `task_started`
   Subagent-а `is_backgrounded: true`. Вызовы Bash Subagent-а — задачи `local_bash`, как у foreground, и их
   `task_started` так же опаздывает: `tool_use` в 3758 мс, `task_started` в 7096 мс.
3. **Хвост файла не нужен для Session worfy.** Тот же путь, что у foreground; файл рос 8 раз; `tool_use` в нём — через
   121–279 мс после прихода в поток. Хвост файла остаётся для Session, которую worfy не держит, — как сейчас.

Источник: поток Session, как у foreground. worfy должен читать поток и между ходами. Отдельный механизм для background
не нужен.

### Случай `summaries`: поле `summary` и `tool_progress`

Foreground Subagent с тремя `sleep 15`, option `agentProgressSummaries` включён. Шаги пришли в поток, как у foreground.
`summary` пришёл один раз, через 31 с работы Subagent-а (33646 мс): `"Running first sleep command"`, у этого
`task_progress` `last_tool_name: null`, `usage {3260, 2, 31027}`. К этому времени шёл уже второй вызов (с 20442 мс):
summary отстал на шаг. Ещё в этом случае пришёл один `tool_progress` — `tool_name: "Agent"`, с parent,
`elapsed_time_seconds: 30`, без `task_id`. В коротких случаях `tool_progress` не было.

Вывод: `summary` для строки не годится — стоит вызова модели, приходит через ~30 с и отстаёт. Сколько стоит сам
summary, запуск не показал: цена случая (0,0013 $) — `total_cost_usd` Session, и входят ли в неё вызовы summary,
неизвестно.

### Subagent Codex

По типам протокола и записи живого Codex (настоящий Codex не запускался; запуск Orchestrator-а Codex не касался):

1. **Шаги приходят в поток той же Session.** Это notification-ы app-server-а на том же соединении, но с `threadId`
   Subagent-а. В `test/fixtures/codex-messages/subagent.jsonl`:
   - строки 48–49 — item `subAgentActivity` (`kind: started`, `agentThreadId` — thread Subagent-а) в thread Session-а;
   - строка 55 — `turn/started` на thread Subagent-а;
   - строки 67 и 72 — `item/started` и `item/completed` с `fileChange` на thread Subagent-а;
   - строки 78–79 — то же с `commandExecution` (`command`, `startedAtMs`);
   - строки 125 и 128 — `subAgentActivity` с `kind: completed`.

   Связь с родителем — `subAgentActivity.agentThreadId` и `collabAgentToolCall.receiverThreadIds`. worfy эти
   notification-ы получает, но не показывает: `CodexSession.notified` отдаёт чужой thread в `items.follow`
   (`src/main/vendors/codex/session.ts:684`), а он берёт оттуда только approvals и usage (`src/main/vendors/codex/items.ts:253`).
2. Аналога `task_progress` нет. `SubAgentActivityKind` — только `started`, `interacted`, `interrupted`, `completed`;
   `CollabAgentState` — `status` и `message`. Имя и аргумент шага — в самом item-е (`commandExecution.command`,
   `fileChange`, `mcpToolCall`), время — `startedAtMs` у `ItemStartedNotification` и `startedAtMs`, `completedAtMs`,
   `durationMs` у item-а.
3. Файла transcript-а нет: Codex не ведёт файла, который worfy читает. Он и не нужен — поток уже есть. Для Codex Session,
   которую worfy не держит (запущенной вне worfy), остаётся `thread/read` (`src/main/vendors/codex/subagents.ts`) —
   статус, как сейчас.

Источник для Ticket-ов 04 и 05: notification-ы app-server-а той же Session с `threadId` Subagent-а. Subagent-а к этому
thread-у приводит `subAgentActivity.agentThreadId` из thread-а Session. Шаг — `item/started` и `item/completed` с
`commandExecution`, `fileChange`, `mcpToolCall`; строку статуса даёт та же общая функция, что у Codex Session. Для этого
`items.follow` должен отдавать эти item-ы наружу, а не только approvals и usage. Для Codex Session вне worfy — статус, как
сейчас.

### Расхождения с записанными решениями

- **Поправка к spec-у.** Spec говорит: «Шагов Subagent-ов Codex в потоке Session нет: worfy читает их из threads Codex»
  («Решено советником», «Codex») и «Шагов Subagent-ов Codex в потоке нет» («Риски»). Это неверно. Шаги приходят на то же
  соединение с `threadId` Subagent-а, и worfy их уже получает — но отбрасывает. Предлагаемая поправка: «Шаги Subagent-ов
  Codex приходят в notification-ах app-server-а той же Session с `threadId` Subagent-а; worfy берёт их оттуда. Для Session
  вне worfy — статус, как сейчас». Spec правит Orchestrator.
- **ADR — расхождений нет.** ADR-0029 считает `task_progress` признаком жизни задачи. Запуск показал, что `task_progress`
  приходит только на шаге, а не раз в N секунд: во время долгого вызова (15 с) его нет. Предел ADR-0029 — 60 минут без
  событий задач. Вызов Bash у Subagent-а длиной от 3 с ещё даёт `task_started` и `task_notification`; про более короткие
  вызовы запуск ничего не показал, но и сам `task_progress` на каждом шаге — событие задач. Решение остаётся в силе. ADR, где было бы записано, что шагов Subagent-а Codex в потоке нет, нет.

### Что Ticket-ам 04 и 05 стоит знать

- Сейчас `sdkMessageToEvents` превращает `task_progress` в `task_activity` с одним `taskId`
  (`src/shared/vendors/claude/events.ts:317`), а `tool_progress` — в `unknown`. `last_tool_name` и `usage` для строки
  статуса надо добавить в разбор.
- Вызов Bash Subagent-а длиной от ~3 с даёт `task_started` и `task_notification` с `task_type: local_bash` и
  `owned_by_subagent: true`. Разбор делает из любого `task_started` событие `subagent`, передавая только `taskType`
  (`src/shared/vendors/claude/events.ts:267-284`), и по `taskType` их никто не отбрасывает: `fold.ts` заводит
  `SubagentRun` на каждый новый `taskId` (`src/renderer/session/fold.ts:212-234`), дерево — сигнал `started`
  (`src/shared/transcript/subagents.ts:255`). Значит, уже сейчас вызов Bash Subagent-а длиной от 3 с показывается как
  отдельный Subagent (`fold.ts:223-234`; вне этого PR). Ticket 05 должен отбрасывать `task_type: local_bash`, когда строит
  строку и шаги Subagent-а. Начало и конец шага берутся из `tool_use` и `tool_result` с `parentToolUseId`, не из этих
  задач.

### Выборы, где Ticket молчит

- Модель — `claude-haiku-5-5` (brief), предел — 0,25 $ на случай (мой выбор: в 10 раз больше ожидаемой цены).
- Третий случай `summaries` добавлен мной: поле `summary` у `task_progress` бывает только с option, а без него вопрос 2
  остаётся без ответа.
- Опрос файлов раз в 200 мс — чтобы мерить задержку точнее, чем 5 с `TAIL_READ_MS`.
