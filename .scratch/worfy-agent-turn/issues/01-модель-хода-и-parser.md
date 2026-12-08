# 01: Модель хода и parser — разделы, вызовы, parallel, retry, Subagent-ы

Type: task
Status: claimed 2026-12-08T20:53Z
Branch: worfy-agent-turn/01
Blocked by: нет — ждал worfy-agent-activity/05 (закрыт 2026-12-04 в PR #2624)
Source: [spec.md](../spec.md), «Ticket-ы», 1; «Решение», 2, 3, 5; «Решено советником» («Граница хода», «Parallel»,
«Retry»); «Решения по реализации» («Модель хода», «Parser»); «Решения по test-ам», Unit и Contract; истории 2, 3, 7;
«Риски» («Внутренний формат Claude Code», «Связь с `worfy-agent-activity`»); «Волны», Wave 1; критик, возражения 1 и 2

Кто: агент. Глубина ревью — `medium`.

## Что происходит

- Ход в worfy уже считает Continuity: его начинает сообщение человека (`src/main/agent/continuity.ts:78-80`). Run
  history делит ходы Orchestrator-а по ходам Claude Code (`src/shared/flight-recorder/from-transcript.ts:24-25`).
- `messageId` ответа модели parser событий Claude Code читает (`src/shared/vendors/claude/events.ts:331`) и кладёт в
  `text` и `thinking`, но не в `tool_use`. Usage ответов в событиях нет.
- Поля Claude Code `turnOrigin`, `turnPosition`, `promptId` — внутренний формат без документации; основа границы хода —
  правило worfy, поля — только сверка (spec, «Решено советником»).
- `worfy-agent-activity/05` закрыт: шаги Subagent-а лежат в своём списке store, Bash-задача Subagent-а
  (`task_type: local_bash`) больше не строка Subagent-а (`src/renderer/session/fold.ts`).
- Общий `messageId` значит «один ответ модели», а не «одновременно»: у 2677 из 3591 ответов с двумя и больше вызовами
  вызовы шли друг за другом (возражение 2 критика).

## Что строить

1. `tool_use` получает `messageId` в `AgentEvent` (`src/shared/agent/events.ts`) — из потока Claude Code и из parser-а
   файла transcript-а (`src/shared/transcript/parse.ts`). Parser берёт usage ответа модели.
2. Чистая функция над `AgentEvent` — модель хода, один формат для live и файла:
   - ход — от сообщения человека до следующего; разделы — ходы Claude Code внутри: от сообщения человека или от отчёта
     Subagent-а до `result`;
   - вызовы с началом и концом; группа одного ответа по `messageId`;
   - parallel — только вызовы, чьи интервалы «вызов → результат» пересекаются;
   - retry — тот же tool с тем же главным аргументом сразу после ошибки;
   - запуск и отчёт Subagent-а; Subagent, который закончил после следующего сообщения, — отметка «после конца хода»;
   - compaction; место под ожидания из журнала (Ticket 02) — входом функции, без чтения файла.
3. Codex: ходы Codex идут через ту же функцию; у старого Codex-хода Subagent — одна полоса без шагов.
4. Своего списка шагов Subagent-а модель не строит: live-шаги — из списка store Ticket-а `worfy-agent-activity/05`.

## Где в коде

- `src/shared/agent/events.ts` — `AgentEvent`, поле `messageId` у `tool_use`
- `src/shared/vendors/claude/events.ts` — разбор сообщений Claude Code (`:331-342`)
- `src/shared/transcript/parse.ts` — parser файла transcript-а: `messageId`, usage, `agentId` Subagent-а (`:128`)
- `src/main/agent/continuity.ts` — правило границы хода, только чтение
- `src/shared/flight-recorder/from-transcript.ts` — образец разделов, только чтение
- `src/shared/agent-turn/` — новый модуль модели хода (имя — предложение; PR называет файлы)
- `test/unit/agent-turn-model.test.ts` (новый), fixtures в `test/fixtures/agent-turn/` (новые)
- `test/contract/transcript-parse.test.ts` — parser: `messageId`, usage, граница хода

## Test-ы

- Unit: модель хода на fixtures — разделы от отчётов Subagent-ов; Subagent после следующего сообщения; parallel по
  пересечению интервалов; два вызова одного ответа один за другим — не parallel (как в transcript-е `3e4ee5e6`, строки
  1551-1553); retry ×3; compaction; ход без вызовов; ход Codex; fixtures без `turnOrigin`, `turnPosition`, `promptId`.
- Contract: parser даёт `messageId` у `tool_use` и usage ответа; граница хода — по сообщению человека.

## Готово, когда

- [ ] Unit test-ы модели хода зелёные, среди них пара вызовов одного ответа один за другим — не parallel.
- [ ] Contract test parser-а: `messageId` у `tool_use`, usage, граница хода — и на fixture без полей Claude Code.
- [ ] `pnpm lint`, `pnpm typecheck`, `pnpm test` — exit 0; `ci-ok` зелёный на head PR.
