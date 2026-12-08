# 01: Модель хода и parser — разделы, вызовы, parallel, retry, Subagent-ы

Type: task
Status: done 2026-12-08T21:48Z
PR: #2800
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
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/agent-turn-model.test.ts` exit 0 · mac - · 03cdcb13303e62e59decc77862cfc160de31dc00
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/agent-turn-model.test.ts` exit 0 · mac - · 7c3057442c8ffac42314eadca7d4d08eb3d487e0
  - evidence: review pass · PR #2800 · - - · 82e77d3cb70a1bdb9ef5a7966f84f9e5f4422c86
- [ ] Contract test parser-а: `messageId` у `tool_use`, usage, граница хода — и на fixture без полей Claude Code.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/transcript-parse.test.ts` exit 0 · mac - · 03cdcb13303e62e59decc77862cfc160de31dc00
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/transcript-parse.test.ts` exit 0 · mac - · 7c3057442c8ffac42314eadca7d4d08eb3d487e0
  - evidence: review pass · PR #2800 · - - · 82e77d3cb70a1bdb9ef5a7966f84f9e5f4422c86
- [ ] `pnpm lint`, `pnpm typecheck`, `pnpm test` — exit 0; `ci-ok` зелёный на head PR.
  - evidence: ci-check pass · https://github.com/IDSAD-XL/worfy/actions/runs/48164115898/job/147837754192 · ci - · 82e77d3cb70a1bdb9ef5a7966f84f9e5f4422c86

## Итог

**Parser.** `tool_use` получил необязательное поле `messageId` (`src/shared/agent/events.ts`): id ответа модели, как у
`text` и `thinking`. Его ставят и разбор потока Claude Code (`mapAssistant`, `src/shared/vendors/claude/events.ts`), и
parser файла (`assistantRecord`, `src/shared/transcript/parse.ts:301`). Codex поле не ставит. Parser кладёт usage
записи ответа в `TranscriptEntry.usage` (`parse.ts:90`). `responseUsages(entries)` (`parse.ts:117`) даёт usage каждого
ответа один раз: ответ записан строками по блоку, у каждой своя usage, берётся наибольшее число каждого поля, как у
`ResponseList` учёта лимитов. Записи SDK-событий (`test/fixtures/sdk-events/claude.json`) и baseline Auto-approval Off
(`test/fixtures/auto-approve/off-baseline.json`) переписаны: у их `tool_use` теперь есть `messageId`.

**Модель хода** — новый модуль `src/shared/agent-turn/`. `agentTurns(events, { vendor, waits })` (`model.ts:170`) —
чистая функция над `AgentEvent`, одна для live и для файла:

- ход начинает сообщение человека — `prompt`, `notice` вида `user` (не прерывание), `command`; эхо `prompt`-а
  отбрасывается, как в store. Поля `turnOrigin`, `turnPosition`, `promptId` модель не читает: с ними сверяется только
  contract test;
- раздел начинают сообщение человека и отчёт background-задачи (`subagent` `finished`). Live отчёт начинает раздел,
  только если у прошлого раздела уже был `result`; в файле `result` нет, и отчёт — своя запись хода Claude Code. Режим
  выбирается по наличию `init` или `result` в событиях (`model.ts:173`). У Codex отчёт раздела не начинает;
- вызов — от `tool_use` до `tool_result`, с первой строкой результата; группа одного ответа — `responses` по
  `messageId`; parallel — только вызовы с пересекающимися интервалами (`parallelOf`, `model.ts:398`), открытый вызов
  открыт до конца раздела, а в последнем идущем — до «сейчас»;
- retry — вызов с ошибкой и следующие сразу за ним вызовы того же tool с тем же главным аргументом (`mainArgument`:
  command, file_path, pattern, url…);
- Subagent принадлежит ходу, который его запустил; закончил после следующего сообщения или всё ещё работает —
  `afterTurnEnd`. Синхронный вызов (старт и конец в одной записи, `model.ts:329`) — не background и не отчёт. Шагов
  Subagent-а модель не строит: вызов с `parentToolUseId` — не вызов хода; задача `local_bash` шага Subagent-а — не
  Subagent, и её конец — не отчёт;
- compaction — строка `Context compacted…` (Claude Code live и Codex) от `status: compacting` перед ней; ожидания
  журнала — вход `waits`, кладутся на вызов по `toolUseId`, иначе по времени.

`turnEventsOf(entries)` (`transcript.ts`) готовит записи файла: только свой поток, время записи, а сводку compaction
(`isCompactSummary`) читает как строку compaction, а не как сообщение человека.

Test-ы: `test/unit/agent-turn-model.test.ts` (новый, 17), блок «transcript parsing for the model of a turn» в
`test/contract/transcript-parse.test.ts` (5), fixtures `test/fixtures/agent-turn/`: `report-sections.jsonl` (с полями
`turnOrigin` и `promptId` для сверки), `one-answer.jsonl` и `retry-compaction.jsonl` (без них), `live-claude.json`,
`codex-history.json`. До правки оба файла красные (модуля нет). Mutant-ы — все красные: parser без `messageId` у
`tool_use` (4 test-а), parallel при `start <= конец группы` (1), parallel по общему `messageId` вместо пересечения
(2), retry без условия «после ошибки» (1).

Прогнаны все test-файлы, которые импортируют затронутые модули (61 contract, 82 unit). Красными были только две
записи событий — `test/unit/claude-events.test.ts` и `test/contract/auto-approve-claude.test.ts`: их `tool_use` без
`messageId`. После правки записей оба файла зелёные. Не проверено: `pnpm test` целиком и gate (по брифу не
запускались), `ci-ok` на head PR.

**Раунд 2** (ревью PR #2800, REJECTED: два mutant-а выжили). Новые unit test-ы в `test/unit/agent-turn-model.test.ts`.
Live-вызов без результата в идущем разделе открыт до «сейчас»: вызов, который начался и вернулся за это время, —
parallel с ним. Прерванный вызов в разделе с `result` открыт до конца раздела, не дальше. Оба красные на mutant-е
`call.end ?? call.start` в `parallelOf`. В `test/fixtures/agent-turn/retry-compaction.jsonl` добавлена запись
`[Request interrupted by user]`. Test «the mark of an interrupted turn…» требует ровно два хода; на mutant-е без
`!INTERRUPT_NOTICE.test(...)` красные три test-а. Свой background Bash Session (`taskType: local_bash`, вызов
главного потока) live больше не Subagent: в файле его старта нет, результат вызова не называет agent. Теперь live
и файл дают одно и то же: нет Subagent-а, а конец задачи — отчёт, с которого начинается раздел. Test на оба пути
до правки был красным.
