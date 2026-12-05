# Ход агента — факты для черновика

Дата: 2026-12-04. Дополняет и правит `fit-live-work.md`, разделы Agent Sequence (`:241-295`) и Agent State Machine
(`:88-164`); их факты здесь не повторяются. SDK — `@anthropic-ai/claude-agent-sdk` 0.3.332 (`package.json:32`), его
типы — `node_modules/@anthropic-ai/claude-agent-sdk/sdk.d.ts`, ниже просто `sdk.d.ts`. Файлы `.scratch/` прочитаны с
origin/main. Числа замера — по transcript-ам этого Project-а (раздел 8).

## Коротко

- **Файл сам размечает ходы.** Запись начала хода несёт `turnOrigin` (`human`, `sdk`, `task_notification`, `peer`) и
  `turnPosition {promptIndex, turnIndex}`; каждый `tool_result` — `promptId` своего хода (10 373 из 10 373). Видел в
  Claude Code 2.1.286–2.1.332. worfy их не читает (`src/shared/transcript/parse.ts:68-76`), формат внутренний (`:9-13`).
- **«Ход» в worfy уже значит две вещи.** Continuity — от сообщения человека (`src/main/agent/continuity.ts:78-79`). Run
  history — и от доставленного отчёта (`src/shared/flight-recorder/from-transcript.ts:24-25`). Live `result` идёт после
  каждого хода Claude Code. Из 2861 начала хода здесь 2364 — task-notification, 363 — человек.
- **Subagent-ы почти все background и переживают свой ход.** 1122 из 1128 вызовов `Agent` — `async_launched`. 824 из
  1096 закончили после конца хода, который их запустил; 232 — после следующего prompt-а человека. В ход «от prompt до
  result» их шаги почти не попадают.
- **Объём хода от prompt-а.** Вызовов tool — медиана 8, p90 60, максимум 474; Subagent-ов — до 60. С шагами
  Subagent-ов — медиана 15, p90 508, максимум 5638. Окно renderer-а — 5000 событий на Session
  (`src/renderer/session/store.ts:63`).
- **Время вызова из файла есть:** запись `tool_use` → запись `tool_result`, медиана 0,3 с, p90 3,1 с. Строки «Turn
  finished» у хода из файла нет: `result` бывает только live (`parse.ts:257-274`).
- **Ожидание permission в файле видно наполовину.** У `tool_result` есть `permissionDecision` (`decision`, `source`).
  `source: user_temporary` — ответил worfy: человек или запомненное Always allow. Длительности нет: такой вызов —
  медиана 0,4 с, p90 252 с. Журнал нужен ради времени ожидания.
- **`messageId` у `tool_use` — правка в три строки.** Блоки одного ответа идут сообщениями с общим `message.id`
  (`sdk.d.ts:3609`); worfy его уже читает (`src/shared/vendors/claude/events.ts:331`); в файле он у всех 10 346 строк с
  `tool_use`. Два и больше вызова в ответе — у 1489 из 7997 ответов, максимум 23.
- **`result.costUsd` — не цена хода,** а нарастающий итог процесса (`sdk.d.ts:5781`); цену хода worfy считает приростом
  (`src/main/agent/turn-cost.ts:16-18`). `result.usage` — без Subagent-ов (`sdk.d.ts:5785`). У учёта лимитов нет scope
  «ход» (`src/shared/ipc/ledger.ts:25-31`).
- **Файлы Subagent-ов старого хода — до 72 MB на ход.** Чтение transcript-а Subagent-а разбирает строки в main
  (`src/main/ipc/claude-home.ts:328-345`, `:488-500`), а ADR-0116 требует разбор transcript-ов в worker
  (`docs/adr/0116-main-thread-budget.md:69-72`).
- **Codex: старый ход — только через процесс** `codex app-server` (`src/main/vendors/codex/history.ts:1-4`). У `Turn`
  есть начало, конец и длительность, worfy их выбрасывает (`history.ts:176-192`). Transcript-а Subagent-а Codex нет
  (`src/main/vendors/codex/subagents.ts:16`).
- **Журнал состояний.** На диске только текущее состояние, `live-sessions.json` (`src/main/agent/live-sessions.ts:1-3`).
  Место журнала — observer реестра (`src/main/agent/session/registry.ts:96-99`), файл на Session — как `guard-log`
  (`src/main/agent/guard-log.ts:1-7`). Копировать transcript нельзя (`docs/adr/0005-worfy-own-state-inventory.md:5`).
- **UI и планы.** Шапка Session view — одна строка 44 px с `overflow: hidden` (`src/renderer/session/session.css:26-38`);
  Hide tools — иконка ради места (`src/renderer/session/HideToolsButton.tsx:4-8`). Run history открывает transcript с
  конца (`src/renderer/flight-recorder/DetailPanel.tsx:304-313`). `worfy-agent-activity` отложил Agent Sequence в Epic
  «отладка» (`.scratch/worfy-agent-activity/spec.md:199-200`).

## 1. Границы хода: live и файл

**Live.** Ход Claude Code начинается с `init` (`src/shared/agent/events.ts:232`) и кончается `result` (`:392-413`).
Session ставит на них `busy` и `idle` (`src/main/agent/session.ts:1269-1291`). Событие `prompt` worfy шлёт только за
сообщение, которое сам отдал агенту (`events.ts:132-137`): ход от task-notification приходит с `init` и `result`, но без
`prompt`. `result.durationMs` рисует строку «Turn finished» (`src/renderer/session/Transcript.tsx:503-510`).

**Файл.** Конец хода в файле ничем не записан. Его задаёт правило:

- Run history: от prompt-а (набранного, доставленного отчёта, сообщения другого агента) до последнего ответа перед
  следующим (`src/shared/flight-recorder/from-transcript.ts:24-25`, `:402-407`).
- Continuity: ход начинает только сообщение человека или `prompt` (`src/main/agent/continuity.ts:78-79`).
- Поля, которые worfy не читает. `turnOrigin` и `turnPosition` — на записи начала хода. Пример
  `origin:promptIndex:turnIndex`: `human:4:4 task_notification:4:5 … human:5:9`. `promptIndex` растёт только от
  человека, `turnIndex` — от каждого хода. `promptId` хода — на каждой записи `tool_result`, у записи ответа его нет.
- `system/stop_hook_summary` стоит в конце хода: 2846 записей на 2866 ходов Claude Code. Так только потому, что у
  Harness есть Stop hook; parser оставляет его, когда hook что-то сказал (`parse.ts:253-255`, `:259-272`).
- Длительность из времени строк считается: `timestamp` есть у каждой записи, его берёт `timedEvent` (`parse.ts:411-414`).

**Usage ответа.**

- Parser его не хранит: `assistantRecord` берёт `message.id` и блоки, `usage` пропускает (`parse.ts:225-247`).
- Чтобы хранил: `messageId` и `usage` в мета `TranscriptEntry` (`parse.ts:39-51`, `metaOf` `:68-76`) — поле схемы и
  несколько строк. Ответ записан строками с одним `message.id`, по блоку на строку: нужен dedupe, как у учёта лимитов.
- Учёт лимитов: `responseFields` оставляет id, модель и числа (`src/main/usage/transcript-responses.ts:40-47`);
  `ResponseList` сводит копии id (`:86-134`): самое раннее время, наибольшие числа (`docs/features/limits-ledger.md:105-108`).
  Читает worker индекса; записи без текста лежат в `<WORFY_DATA_DIR>/usage-index/` (`limits-ledger.md:209-214`).

**Токены и цена старого хода.**

- Из учёта напрямую — нет: scope — period, run, Ticket, Session за период (`src/shared/ipc/ledger.ts:25-31`).
- Запись ответа знает Session, Subagent и время (`src/shared/usage/response.d.mts:4-33`). Вопрос worker-у «ответы
  Session и её Subagent-ов внутри хода» даст токены и вес в API-долларах без нового разбора. Доля недели — k × вес
  (`limits-ledger.md:114-121`).
- Из файла — да: usage есть у каждой строки ответа (19 894 из 19 894).
- Live: цена хода — прирост `costUsd` с прошлого `result` (`src/main/agent/turn-cost.ts:16-18`, `costSinceLast`
  `:38-40`). `message.usage` у потоковых сообщений «не финальный» (`sdk.d.ts:3609`).

## 2. Вызовы одного ответа модели

- SDK: сообщение assistant на каждый законченный блок; несколько подряд делят `message.id` (`sdk.d.ts:3609`).
  `tool_use` идёт в таком же сообщении.
- worfy берёт `message.id` для всех блоков (`src/shared/vendors/claude/events.ts:331`), но кладёт его только в `text`
  и `thinking` (`:336`, `:338`), не в `tool_use` (`:339-342`).
- Файл: `message.id` есть у всех 10 346 строк ответа с `tool_use`; в каждой строке ровно один блок.
- Самое малое изменение: `messageId: z.string().optional()` в `tool_use` (`src/shared/agent/events.ts:266`) и по полю
  в `mapAssistant` (`src/shared/vendors/claude/events.ts:341`) и `assistantRecord` (`parse.ts:241`). Codex
  (`src/main/vendors/codex/items.ts:157-172`) поле не ставит, отсюда `optional`.
- Fake agent даёт каждому вызову свой ответ `msg_<toolUseId>` (`src/main/agent/fake-query.ts:492`): test параллельных
  вызовов потребует правки его script-а.
- Индекс учёта лимитов держит из вызовов только `Agent` и `SendMessage`
  (`src/main/usage/transcript-index/parsers.ts:120-130`). Вызовы старого хода читаются из самого transcript-а.
- Retry: после 151 из 167 ошибок tool следующий вызов — тот же tool (грубая проверка по имени).
- ~~Поправка к `fit-live-work.md:264`: parallel надёжнее узнавать по общему `messageId`~~ — неверно, см. разбор
  критика `docs/product/critic/worfy-agent-turn-2026-12-04.md`, возражение 2. Общий `messageId` — «один ответ», а не
  «одновременно»: у 2677 из 3591 ответов с двумя и больше вызовами вызовы шли друг за другом. Parallel — только по
  пересечению интервалов.

## 3. Шаги Subagent-ов

**Live.**

- По умолчанию SDK шлёт от Subagent-а только `tool_use` и `tool_result` с `parent_tool_use_id`; текст и thinking — с
  `forwardSubagentText` (`sdk.d.ts:1864-1869`). worfy его не ставит (`src/main/vendors/claude/options.ts:943-945`).
- Foreground: вызовы приходят с `parentToolUseId` и временем прихода; fold их отбрасывает (`src/renderer/session/fold.ts:6-8`).
- Background: проверено spike-ом, Ticket 01 Epic-а `worfy-agent-activity` (#2607, раздел «Итог» файла
  `.scratch/worfy-agent-activity/issues/01-spike-откуда-брать-шаги-subagent-ов.md` на main). Шаги background
  Subagent-а Claude Code приходят в поток Session — `tool_use` и `tool_result` с `parentToolUseId` вызова Agent — и
  после `result` хода. Хвост файла нужен только Session, которую worfy не держит: терминал, Session до перезапуска
  worfy. Шаги Subagent-а Codex — notification-ы app-server-а той же Session с `threadId` Subagent-а. Здесь background —
  1122 из 1128 Subagent-ов, так что live-часть хода берёт шаги из потока.
- Возможный запасной источник — hooks SDK: внутри Subagent-а в hook input есть `agent_id` (`sdk.d.ts:181-183`).

**Файл.**

- Subagent view читает `subagents/agent-<id>.jsonl` каналом `claudeHome.subagentTranscript`
  (`src/shared/ipc/claude-home.ts:291-304`); путь — `subagentTranscriptPath`, и в папках workflow-run-ов
  (`src/main/claude-home/subagents.ts:167-173`). Окно — 4 MB с конца и «Load earlier» (`claude-home.ts:133-138`).
- Строки разбирает main (`src/main/ipc/claude-home.ts:328-345`, `:488-500`); в worker идёт только дерево Subagent-ов
  (`:521`). Поправка к `fit-live-work.md:262-263`: worker читает хвосты Run history, не Session view и Subagent view.
- Связь хода с файлами есть: результат `Agent` называет `agentId` (`parse.ts:126-144`;
  `src/shared/transcript/subagents.ts:12-16`). Sequence старого хода найдёт файлы своих Subagent-ов без поиска.
- Цена: ход с 60 Subagent-ами — 60 файлов, 72 MB. Ход с наибольшим числом вызовов — 474 своих и 5164 в Subagent-ах.
  У 30 Session-ов замера — 1169 файлов Subagent-ов, 1,7 GB.
- 824 из 1096 background Subagent-ов закончили после конца своего хода: их шаги лежат во времени следующих ходов.

## 4. Codex

- Live: `turn/started` → `init`, `turn/completed` → `result`, `error` тоже даёт `result`
  (`src/main/vendors/codex/items.ts:12-16`). У `result` `costUsd: 0`, `numTurns: 1`, `durationMs` от Codex (`:447-466`).
- Вызовы: `item/started` → `tool_use`, `item/completed` → `tool_result` (`items.ts:9-11`), `parentToolUseId: null`
  (`:157-172`). Subagent-ы — только вызов `collabAgentToolCall` с `receiverThreadIds` (`:166-169`); другие thread-ы
  процесса идут через `follow()` и событий не дают (`:1-4`).
- Прошлый ход: `thread/read {includeTurns: true}` (`src/main/vendors/codex/history.ts:13-18`), каждый вопрос — свой
  короткий `codex app-server` (`:1-4`). У Flight Recorder так же (`docs/features/flight-recorder.md:307-308`).
- У `Turn` есть `startedAt`, `completedAt`, `durationMs` (`src/main/vendors/codex/protocol/ts/v2/Turn.ts:35-43`), у
  item — `startedAtMs`, `completedAtMs` (`.../v2/ThreadItem.ts:41-45`). `codexTranscript` берёт только времена item-ов,
  конец и статус хода теряет (`history.ts:176-192`). Вернуть их — небольшая правка там же.
- Токенов хода в истории нет, только сумма thread-а (`history.ts:19-20`). Live счётчики каждого запроса модели worfy
  держит в памяти 8 дней (`docs/features/limits-ledger.md:162`).
- Transcript-а Subagent-а Codex, который worfy читает, нет, его Node ничего не открывает
  (`src/main/vendors/codex/subagents.ts:16`). Нет и read-only view, где стоял бы переключатель.
- Без процесса ход Codex показывает только увиденное live: свои вызовы со временем, `result`, `collabAgentToolCall`.

## 5. Запись состояний Session

**Где меняется.** Одна точка — `setState`, она шлёт `state` (`src/main/agent/session.ts:1327-1334`). Переходы:
`starting` (`:422`, `:981`); `busy` при отправке (`:1016`) и на `init` (`:1279-1280`); `idle` на `result`
(`:1282-1291`); `needs_permission` ↔ `busy` по числу открытых запросов (`:1233-1237`); `error` (`:1227`); `closed`
(`:1000`).

- Запросы обоих Vendor-ов идут через gate: `permission_request` с `toolUseId`, потом `permission_resolved`
  (`src/main/agent/permissions.ts:105-147`). `toolUseId` у Codex — `itemId` (`src/main/vendors/codex/approvals.ts:67`),
  у Claude — `toolUseID` canUseTool (`src/main/vendors/claude/session.ts:142`).
- Запомненное Always allow отвечается без события (`permissions.ts:108-110`).

**Что пишется сегодня.**

- `live-sessions.json`: Session-ы с ходом или очередью, только текущее состояние. Запись уходит, когда Session idle с
  пустой очередью; время события обновляет её не чаще раза в 30 с (`src/main/agent/live-sessions.ts:1-3`, `:13-17`;
  схема — `src/shared/agent/live-sessions.ts:33-55`).
- Continuity читает этот файл и transcript прерванного хода (`src/main/agent/continuity.ts:1-11`). Истории состояний
  нет. Journal Autopilot пишет отказы и решения Auto-approval, только у run-а (`events.ts:198`, `:217-218`).

**Где проще всего дописывать журнал.**

- Observer реестра получает каждое событие каждой Session, и main-only тоже (`src/main/agent/session/registry.ts:96-99`,
  `:120-131`). Так сделаны `live-sessions.ts` (`:5-7`, `observe` `:59`) и цена ходов (`turn-cost.ts:8-10`).
- Нужные события уже одни для Claude и Codex: `state`, `permission_request`, `permission_resolved`, `question_request`,
  `question_resolved`, `status`, `result`, `quiet`.
- Файл — по образцу `<WORFY_DATA_DIR>/guard-log/<id>.jsonl`, файл на Session (`guard-log.ts:1-7`); папку Project-а даёт
  `dirOf(projectId)`, как у `live-sessions.ts` (`:65`).
- Строка без текста: время, состояние, `toolUseId`, `status`, числа `result`. `costUsd` в ней — нарастающий итог, цену
  хода считать приростом (`turn-cost.ts:38-40`).
- Оценка: ~5 строк по ~100 байт на ход Claude Code — около 1,5 MB в неделю на этот Project. `status: requesting` в
  fixtures приходит раз на ход (`test/fixtures/sdk-messages/controls.jsonl`).

**SDK hooks против observer-а.**

- Hooks есть только у Claude Code: `HOOK_EVENTS` (`sdk.d.ts:959`) — PreToolUse, PostToolUse, PostToolUseFailure,
  PermissionRequest, PermissionDenied, PreCompact, PostCompact, SubagentStart, SubagentStop, Stop и другие.
- worfy ставит PreToolUse (`src/main/vendors/claude/options.ts:500-529`) и SessionStart с PostModelSwitch
  (`:577-588`), склейка — `:971-972`. Поправка к `fit-live-work.md:133`: `:495` и `:572` — строки doc-комментариев.
- PreToolUse идёт до canUseTool (`options.ts:490-491`): начало ожидания он точнее `permission_request` не даёт.
- Hook — лишний вызов в процессе Claude Code на каждый tool, а те же факты уже приходят событиями. Состояний worfy
  (`needs_permission`, очередь, `quiet`) в hooks нет. Плюс hooks один — `agent_id` Subagent-а (`sdk.d.ts:181-183`).

**Правила записи и хранения.**

- ADR-0005: состояние worfy — в его папке данных; записанное в transcript-ах читать, а не копировать
  (`docs/adr/0005-worfy-own-state-inventory.md:5`). Вызовы и их время в transcript-е есть; длительности ожидания и
  итога хода — нет.
- «Журналы worfy пишут только замаскированный текст» (`.scratch/worfy-prompt-privacy/spec.md:229`). Событие `mcp` не
  пишет ни один journal или log (`events.ts:169`).
- Сроки: log блоков main thread — ротация 1 MiB, до 4 MiB (`docs/adr/0116-main-thread-budget.md:84-86`), так же
  `[link]` lines (`docs/features/storage-and-diagnostics.md:243-245`); `usage-index` — 35 дней (`limits-ledger.md:213-214`);
  journal Assistant-а — 14 дней, его `usage.json` — 8 дней (`ADR-0005:115`, `:92`); call log Harness — 7 дней
  (`.scratch/worfy-stuck-agents/spec.md:342-343`). `guard-log` не чистится вовсе (`ADR-0005:149-150`) — не образец.

## 6. Шапка Session view

- `src/renderer/session/SessionView.tsx:387-473`, слева направо: иконка (у Product Session — метка), заголовок, Vendor
  badge Session Node, chip состояния, SessionPicker, разделитель, Model, Effort, Permissions, доля недели, пустое место,
  Hide tools (`:470`), Interrupt (`:471`). Кнопки — SessionPicker, Hide tools, Interrupt; остальное — подписи.
- Места мало: 44 px, одна строка, `overflow: hidden` (`src/renderer/session/session.css:26-38`). Первой сжимается модель
  (`SessionView.tsx:428`). Hide tools — иконка: слово отнимало бы место у заголовка при ширине окна по умолчанию
  (`HideToolsButton.tsx:4-8`). У Product Session нет Hide tools и «layout switch» (`SessionView.tsx:423-424`).
- Готовый компонент на два положения — `SegmentedControl` (`src/renderer/theme/primitives.tsx:76`); его уже ставят в
  шапку окна (`src/renderer/shell/ViewZone.tsx:311`).
- Read-only view Subagent-а (`src/renderer/session/ExternalSessionPanel.tsx:205-238`): стрелка назад, заголовок, chip,
  SessionPicker, «<тип> · of <Session>» ссылкой, Hide tools. Ниже — Find, transcript с «Load earlier», строка
  «Read-only: Subagent transcript» (`:240-262`; `read-only-line.ts:36`). Поля ввода и rail нет.

## 7. Из Run history в transcript

- Вкладка Links: `transcriptOf` выбирает Session или Subagent (`src/renderer/flight-recorder/DetailPanel.tsx:274-280`),
  кнопка зовёт `openSession` (`:304-313`).
- `OpenedSession` — Node, Project и `external {sessionId, agentId}`, без времени (`src/renderer/session/navigation.ts:20-28`).
  Transcript открывается на последних 4 MB и к времени span-а не прокручивает.
- Чтобы открыть Sequence на ходе, нужно:
  - поле хода в `OpenedSession`: время начала или `promptId`;
  - байт начала хода. Run history уже ищет место по времени делением файла пополам
    (`src/main/flight-recorder/wave-prompts.ts:5-7`, кусками по 64 KiB `:26`);
  - чтение окон до этого байта. Find уже так доходит до старых совпадений (`src/renderer/session/transcript-find.ts:199-206`);
    `offsets` событий есть в ответе чтения (`src/shared/ipc/claude-home.ts:158-159`).
- Span хода — `TurnFact` с `start`, `end`, `session` (`src/shared/flight-recorder/facts.ts:243-252`); он начинается и с
  доставленного отчёта, то есть это ход Claude Code. Span агента открывает файл Subagent-а: место искать не нужно.

## 8. Объём

Замер 2026-12-04. Transcript-ы этого Project-а: 30 самых новых файлов Session без файлов Subagent-ов, 323 MB, самый
большой — 206 MB, за 7,7 дня. Файлы читались потоком, наружу шли только числа. Ход — от prompt-а человека до
следующего; prompt — набранный текст, slash command или сообщение из очереди. Task-notification и служебные записи ход
не начинают. Ходов — 415.

| Что | Медиана | p90 | Максимум |
|---|---|---|---|
| Вызовы tool за ход, свои | 8 | 60 | 474 |
| Subagent-ы, запущенные за ход | 0 | 6 | 60 |
| Вызовы за ход с шагами Subagent-ов | 15 | 508 | 5638 |
| Вызовы за ход Claude Code (2866 ходов) | 2 | 8 | 97 |
| Длительность вызова | 0,3 с | 3,1 с | 696 мин |
| Длительность хода от prompt-а | 6,6 мин | 131 мин | 97 ч |

- Ходов без вызовов — 40, с Subagent-ами — 193; ходов Claude Code на ход от prompt-а — в среднем 6,9. Максимум 97 ч —
  Orchestrator, которому человек не писал несколько дней, а ходы шли от task-notification.
- Ответов с вызовами — 7997, с двумя и больше — 1489, максимум в одном — 23. Отрицательных длительностей нет.
- Ошибок tool — 167, до 12 за ход. На запрос разрешения ответил worfy 93 раза, до 29 за ход. `Agent`: background —
  1122, foreground — 6.

## 9. Пересечения

**`worfy-stuck-agents`** (Ticket-ы 01–10 done, 11 и 12 blocked).

- UI: chip `busy · quiet N min` (в main: `src/renderer/session/format.ts:17-23`), пункт hint line с Interrupt и
  Restart, `quiet N min` у Subagent Node и в rail (`.scratch/worfy-stuck-agents/spec.md:304-314`). События `alive` и
  `quiet` (`src/shared/agent/events.ts:338-350`) Sequence может взять для отметки тишины.
- Вне Epic-а: подсказка и отказ при зацикливании, Codex-паритет детектора (`spec.md:383-389`); показ call log в UI (`:414`).

**`worfy-agent-activity`** (11 Ticket-ов, все open).

- Agent Sequence вынесен в следующий Epic «отладка» (`.scratch/worfy-agent-activity/spec.md:199-200`).
- Зависит от Ticket-а 01 (spike): без него live Sequence не знает шагов background Subagent-ов.
- Трогает Ticket 02 — модуль «события → строка», Subagent по `parentToolUseId`, пересчёт по одному событию
  (`spec.md:158-160`) — и решение «у Subagent-а свой короткий список шагов вне предела 5000» (`:162-163`): Sequence
  нужны все шаги хода.
- Ticket 05 открывает строку Subagent-а в transcript с шагами live (`spec.md:211-212`) — та же строка, куда смотрит
  Sequence. Ticket 09 — сценарий `test:frames` с открытой строкой Subagent-а (`:189-191`).

## 10. Бюджеты и окно строк

- Кадры: Session 142 MB, 1700 Subagent-ов, пять работают; нет кадра > 200 ms, p99 — 16 ms
  (`test/e2e/frame-budget.spec.ts:14-26`); не на macOS — только под `test:frames` (`:44`). Сценарий ждёт Canvas — Node
  Orchestrator-а, Session Node, Subagent Node (`:201-203`) — и Session view не открывает: Sequence он не увидит.
- Main thread: p99 ≤ 50 ms, ни одного блока > 200 ms (`docs/adr/0116-main-thread-budget.md:17-20`). Разбор
  transcript-ов — в worker индекса, обновления — push не чаще раза в секунду на ключ (`:69-72`); Amendments перенесли
  туда деревья Subagent-ов и хвосты live Run-а (`:146-158`).
- Окно строк Transcript: до 150 строк рисуются все, дальше — видимые и 1000 px вокруг, не больше 250
  (`src/renderer/session/fold.ts:306-315`). Окно считает чистая `rowWindow` по высотам строк (`:327-346`); высоты меряет
  и место держит компонент в `Transcript.tsx` (`:866-878`), наружу это не вынесено.
- Sequence из строк по вертикали (сообщение — строка) возьмёт `rowWindow`, `spanOf`, `stepOf` как есть; измерение и
  якорь придётся вынести из `Transcript.tsx` или повторить.
- Ход с 5638 вызовами — больше 11 000 событий `tool_use` и `tool_result`, а окно — 5000 (`store.ts:63`). Live такой ход
  не помещается; его надо дочитывать из файлов.

## 11. Privacy

- Spec `worfy-prompt-privacy` принят 2026-11-28, все 9 Ticket-ов open. Цель — значения не уходят поставщику модели и
  агент их не разносит; «Локальные файлы и экран — не цель» (`.scratch/worfy-prompt-privacy/spec.md:61-62`). Ввод tools
  на экране он не маскирует; то, что агент читает сам, — отдельный Epic (`:63-65`).
- События Session несут только замаскированный текст; настоящие значения подставляет только вид чата через канал
  `local`, Link его не открывает (`spec.md:209-212`).
- Что нужно Sequence: читать те же события, что Transcript, — тогда нового выхода данных нет. Prompt — как в событии,
  замаскированным; настоящие значения — только через `local`, как чат; на Linked machine — placeholder-ы. Журнал
  состояний — без текста: `toolUseId` и имя tool, без ввода; так решил владелец (`docs/product/affectui/map.md:122-124`).
- Work track показывает только имена (`docs/features/work-track.md:186-187`). Sequence в Session view ближе к
  Transcript; правило Work track к нему не относится, если черновик не решит иначе.

## Что не проверено

- ~~Приходят ли шаги background Subagent-а в поток Session~~ — приходят, spike #2607 (раздел 3). Срабатывают ли
  внутри него hooks SDK — не проверено.
- Как часто приходит `status: requesting`: в fixtures — раз на ход, настоящий поток не смотрел.
- `turnOrigin`, `turnPosition`, `promptId`, `permissionDecision` — внутренний формат без документации; останутся ли
  после 2.1.332 — неизвестно. Смысл `source: user_temporary` выведен из данных.
- Записи `api-request` (9832 в 30 файлах, со временем) — возможно, время каждого запроса к модели; не разбирал.
- Замер — только Claude Code и этот Project; ходы Codex не мерил. Объём журнала — оценка. Место в шапке при ширине
  окна по умолчанию не мерил. Приложение, test-ы и модель не запускал.
