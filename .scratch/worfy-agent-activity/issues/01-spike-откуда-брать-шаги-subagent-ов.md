# 01 — Spike: откуда брать шаги Subagent-ов — поток Session, `task_progress` или хвост файла transcript-а

Type: spike
Status: claimed 2026-12-04T17:06Z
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
- [ ] «Итог» отвечает на три вопроса для foreground и background Subagent-а Claude Code и для Subagent-а Codex, с
      выводом запуска и ценой каждого запуска.
- [ ] «Итог» называет источник шагов для каждого случая, который возьмут Ticket-ы 04 и 05.
- [ ] `pnpm lint`, `pnpm typecheck`, `pnpm test` — exit 0; `ci-ok` зелёный на head PR.
  - evidence: test-run pass · `pnpm lint && pnpm typecheck` exit 0 · mac - · f6143ce277a3836dd9dd7842544bcedbb0b2c742

## Итог

Работа разделена на две части (правило владельца: агент не запускает настоящий Claude Code и не тратит токены).
Часть по типам готова: она ниже. Вывод запуска и цена — **ждёт запуска Orchestrator-а**: команда — в разделе
«Команда запуска». Выбор источника для background Subagent-а Claude Code тоже ждёт запуска.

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

Вывод запуска и цена: **ждёт запуска Orchestrator-а**.

### Что говорят типы: Claude Code, общее

- `SDKAssistantMessage.parent_tool_use_id` (`sdk.d.ts:4004`): «non-null when the message was produced inside a subagent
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

1. Шаги в потоке Session с `parentToolUseId` — да, по типам: `tool_use` и `tool_result` с `parent_tool_use_id`, равным id
   вызова Agent. Это совпадает с тем, что spec уже знает. Запуск подтверждает и меряет время прихода.
2. `task_progress` даёт имя последнего tool и счётчики (вызовы, токены, длительность задачи). Аргумента и времени шага нет;
   их берут из `tool_use` в потоке и из времени его прихода. `summary` — только с option, за вызов модели.
3. Хвост файла не нужен, если запуск подтвердит пункт 1.

Источник (предварительно, по типам): поток Session — `tool_use`/`tool_result` с `parentToolUseId`; `task_progress` — для
счётчиков строки. Окончательно — после запуска.

### Background Subagent Claude Code

1. Типы не делят Subagent-ов на foreground и background: ни в описании `parent_tool_use_id`, ни у `forwardSubagentText`
   такого деления нет. `agentProgressSummaries` прямо «applies to both foreground and background subagents». Но придут ли
   `tool_use` background Subagent-а в поток после `result` хода, когда Session ждёт ввода, — типы не говорят. Это главный
   вопрос запуска.
2. `task_progress` — тот же тип, что у foreground.
3. Файл — `<claude-home>/projects/<project-dir>/<session-id>/subagents/agent-<agent-id>.jsonl` и `agent-<agent-id>.meta.json`
   рядом (`src/main/claude-home/subagents.ts`). Растёт ли он по ходу работы и с какой задержкой — покажет запуск.

Источник: **ждёт запуска Orchestrator-а**. Если шаги приходят в поток — поток, как у foreground. Если нет — хвост файла
раз в `TAIL_READ_MS` (5 с, `src/renderer/session/agent-tails.ts`), с задержкой, которую измерит запуск.

### Subagent Codex

По типам протокола и записи живого Codex (настоящий Codex не запускался):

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

Источник: notification-ы app-server-а Session с `threadId` Subagent-а; Subagent находится по
`subAgentActivity.agentThreadId`. Для Session вне worfy — статус, как сейчас.

### Расхождения с записанными решениями

- **Spec, не ADR.** Spec говорит: «Шагов Subagent-ов Codex в потоке Session нет» («Решено советником», «Codex»; «Риски»).
  Типы и запись живого Codex говорят обратное: шаги приходят на то же соединение, worfy их отбрасывает. Ticket-ам 04 и 05
  это даёт источник для Codex, которого spec не ждал. Решать, брать ли его в этот Epic, — Orchestrator-у.
- ADR о потоке событий Session это не задевает. ADR-0029 считает `task_progress` признаком жизни задачи; ни типы, ни
  выбор выше этого не меняют. ADR, где было бы записано, что шагов Subagent-а Codex в потоке нет, нет.

### Выборы, где Ticket молчит

- Модель — `claude-haiku-5-5` (brief), предел — 0,25 $ на случай (мой выбор: в 10 раз больше ожидаемой цены).
- Третий случай `summaries` добавлен мной: поле `summary` у `task_progress` бывает только с option, а без него вопрос 2
  остаётся без ответа.
- Опрос файлов раз в 200 мс — чтобы мерить задержку точнее, чем 5 с `TAIL_READ_MS`.
