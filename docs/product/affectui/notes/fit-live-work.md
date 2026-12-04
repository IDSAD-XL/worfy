# Работа агентов на виду: девять идей affectUI против данных worfy

Заметка темы [affectui](../map.md), 2026-12-04, main `2592c55aa`.

Задача владельца: работа агентов от пользователя скрыта, и пока агенты думают, смотреть не на что. Ещё нужны средства,
чтобы отлаживать, как идёт workflow. Владелец выбрал девять компонентов affectUI. Их код он брать не будет, только вид и
идею.

Ближайшие поверхности worfy уже найдены в [mapping-worfy.md](mapping-worfy.md), здесь они не повторяются. Эта заметка
отвечает на другое: какие данные уже есть, каких нет, где это могло бы жить, что уже в планах, чем рискуем и сколько это
работы.

Как читать:

- `path:line` — строки, прочитанные на main `2592c55aa`. `sdk.d.ts` — файл
  `node_modules/@anthropic-ai/claude-agent-sdk/sdk.d.ts`, версия SDK 0.3.289.
- «Live» — данные меняются, пока агент работает. «После» — данные появляются, когда шаг кончился, или читаются по запросу.
- Размер — оценка: S — 1–2 Ticket-а, M — 3–6, L — 7 и больше.

Слова:

- **Autopilot run** — запуск, в котором worfy сам шлёт Wave-ы Epic-а Orchestrator-у. У run-а есть journal — файл JSONL с
  его событиями.
- **Wave** — Ticket-ы Epic-а, которые идут параллельно.
- **Stage** — шаг Pipeline, на котором стоит Ticket: Implementing, CI, Agent review и другие.
- **Ход** (turn) — от сообщения агенту до конца его ответа.

## Коротко

**Что пользователь видит во время долгого хода.**

- Session view: chip `busy`. Через 10 минут без признаков жизни — `busy · quiet N min` и строка с Interrupt и Restart
  (`docs/features/sessions.md:118-133`).
- Transcript: текст идёт по мере записи. У вызова tool и у строки Subagent-а — спиннер `running`
  (`src/renderer/session/Transcript.tsx:338-365`).
- Шаги внутри Subagent-а в transcript не попадают. Fold рисует только главный поток Session-а
  (`src/renderer/session/fold.ts:6-8`).
- Заглянуть внутрь можно только по одному Subagent-у: открыть его transcript из rail. Он перечитывается раз в 2 с
  (`src/renderer/claude-home/useClaudeHome.ts:102-103`).
- Context meter меняется только после хода и после compaction (`src/renderer/session/composer/ContextMeter.tsx:8-14`).
- Строка «что делает сейчас» (`Reading map.md · 4 s`) и summary от Haiku есть только у Product Session
  (`src/renderer/session/Transcript.tsx:842`; `docs/features/product-session.md:96-114`).
- Canvas: Session Node показывает последний текстовый блок Session-а, а до него — `Working…`
  (`src/renderer/canvas/nodes/SessionNode.tsx:229-235`, `:772-778`). Subagent Node — задачу, статус и таймер
  (`docs/features/sessions.md:639-646`).
- Epic frame во время Autopilot run: строка `Wave 2 · running` или `Wave 2 · 4 background tasks`
  (`docs/features/autopilot.md:104-111`). Ручной Run wave такой строки не даёт (`docs/features/autopilot.md:98-100`).
- Карточка Ticket-а весь ход стоит на Implementing. Stage меняется только на claim, PR, CI, mark, merge и done
  (`docs/features/workflow.md:347-365`).
- Ближе всего к live — Run history открытого Autopilot run-а: полосы агентов растут до линии now, пересчёт не чаще раза в
  5 с (`docs/features/flight-recorder.md:230-236`). Единица там — агент целиком, без его шагов.

**Данные готовы: нужен вид или одно поле.**

- Context Map. SDK уже отдаёт разбивку контекста. worfy отбрасывает её в одной функции.
- Agent Loop. Возвраты на прежнюю Stage уже посчитаны как попытки `#N`, но только в Autopilot run.
- Agent Sequence. События и transcript-ы Claude Code содержат все вызовы с временем.
- Agent Lanes. История есть в Work track. Шаги Subagent-ов приходят в поток событий, и fold их отбрасывает.
- Agent Recap. Данные есть, но в трёх местах: Assistant, Work track и journals.

**Нужны новые данные.**

- Conflict Radar. Нет попарной проверки двух открытых веток.
- Repo Map. Нет списка файлов репозитория с размером. Нет раскладки treemap.
- Agent State Machine. История Stage вне Autopilot run не считается. Смены состояния Session нигде не пишутся.
- Agent Overlap Map между людьми. Общего состояния для нескольких людей нет. Карта «команда» — не раньше E4.

**Самые дешёвые и полезные.**

1. Строка «сейчас» у каждого Subagent-а и Session-а — первый шаг Agent Lanes. S, без вызова модели. Прямо отвечает на
   «смотреть не на что».
2. Context Map для Claude Code. S, без вызовов API.
3. Дуги Agent Loop в Run history. S. Это средство отладки workflow: видно, где Ticket возвращался назад и сколько раз.

**Общие риски.**

- `test:perf`: блокировки main thread — p99 не больше 50 ms, ни одной дольше 200 ms
  (`package.json:20`; `test/contract/main-thread-budget.test.ts:9-11`).
- `test:frames`: кадр окна — p99 не больше 16 ms, ни одного дольше 200 ms, пока Session стримит. Fixture — Session 142 MB
  и 1700 Subagent-ов, пять из них работают (`package.json:21`; `test/e2e/frame-budget.spec.ts:18-26`). Любой live-вид
  попадает под оба test-а.
- `test:frames` на Windows пропускается (`test/e2e/frame-budget.spec.ts:44`).
- Privacy. Черновик `worfy-prompt-privacy` (принят 2026-11-28): события Session несут только замаскированный текст,
  настоящие значения видит только чат, по каналу `local`, который Link не открывает
  (`docs/product/prompt-privacy/drafts/worfy-prompt-privacy.md:205-208`). Новый вид должен читать те же события.
- Вызов модели нужен только для текстовых summary. Всё остальное считается из событий, файлов и git.

## Agent State Machine

Один агент как диаграмма состояний: переходы со счётом, повторы — петлями, текущее состояние подсвечено.

**1. Сегодня.** Пары нет (`mapping-worfy.md:867`). Ближе всего:

- Stepper на карточке Ticket-а и Pipeline board: состояние — Stage, флаги `!` и `↺`
  (`docs/features/workflow.md:333-336`, `:367-378`; `src/renderer/pipeline/Stepper.tsx`,
  `src/renderer/pipeline/PipelineBoard.tsx`).
- Chip состояния Session-а: шесть состояний (`docs/features/sessions.md:105-116`;
  `src/renderer/session/SessionStateChip.tsx`).
- Run history: строки Stage с попытками `#2` (`docs/features/flight-recorder.md:155-161`;
  `src/renderer/flight-recorder/Timeline.tsx`).

«Один агент» в worfy можно понять тремя способами. От выбора зависят данные.

- (а) Ticket. Состояния — Stages Pipeline.
- (б) Session или Subagent. Состояния — idle, busy, needs_permission, error и шаги хода: thinking, вызов tool, ответ,
  compaction.
- (в) Autopilot run. Состояния — фазы цикла: starting, sending, turn, tasks, settling, stopped
  (`docs/features/autopilot.md:279-289`).

**2. Данные, которые есть.**

- (а) Flight Recorder проигрывает события Ticket-а через `stageOf`. Шаг назад открывает прежнюю Stage заново, с попыткой
  `#N` (`src/shared/flight-recorder/spans.ts:252-257`). Это только Autopilot run. Journal пишется по ходу run-а,
  timeline открытого run-а пересчитывается live.
- (а) Вне run-а есть только текущая Stage и флаг `rework: boolean`, без счёта (`src/shared/workflow/pipeline.ts:239-240`,
  `:408`). Stages пересчитываются на каждом изменении полей Ticket-а и раз в 60 с (`docs/features/workflow.md:440-443`).
- (б) Live-события Session-а: `state` (`src/shared/agent/events.ts:14`, `:414`), `status` со значениями `requesting` и
  `compacting` (`:388-389`), `tool_use` и `tool_result` (`:266-267`), `permission_request` (`:100-114`). Окно держит
  последние 5000 событий Session-а (`src/renderer/session/store.ts:63`).
- (б) Transcript-файл Claude Code держит вызовы и ответы с временем. Состояний worfy в нём нет.
- (б) Call log Harness: PostToolUse hook пишет последние 20 вызовов каждого агента и совпадения с шаблонами циклов
  (`harness/hooks/calls.mjs:1-8`). Ввод и пути там — хэши (`:20-22`). Read, Grep и Glob не пишутся (`:7`).
- (в) Фазы run-а живут в памяти цикла. В journal есть Wave-ы, ожидания и остановка (`docs/features/autopilot.md:424-454`).

**3. Данных нет — откуда взять.**

- (а) История Stage вне Autopilot run. Источники — те же, что у Flight Recorder и Work track: GitHub (PR, CI, marks на
  каждом head) и git log строки `Status:` (`docs/features/work-track.md:209-219`). Нужен reader по всей жизни Ticket-а.
- (а) Сводка переходов по многим Ticket-ам, например «Agent review → Implementing, 14 раз за Epic». Это и есть отладка
  workflow. Считается из тех же spans, нового источника не нужно.
- (б) Запись смен состояния Session-а: события `state` никуда не пишутся. Источник — SDK hooks в процессе: PreToolUse,
  PostToolUse, SubagentStart, SubagentStop, PreCompact и другие (`sdk.d.ts:959`). worfy уже ставит такие hooks
  (`src/main/vendors/claude/options.ts:495`, `:572`).
- (б) У Codex шаги Subagent-ов в поток родителя не приходят: у всех событий Codex `parentToolUseId: null`
  (`src/main/vendors/codex/items.ts:157-173`).

**4. Где может жить.**

- Popover у Stepper-а на карточке Ticket-а.
- Focus mode Ticket-а, над текстом.
- Detail panel Run history, для строки Ticket-а.
- Шапка Pipeline board: граф переходов по всем Ticket-ам Epic-а или Project-а.
- Rail Session view: состояния Session-а и её Subagent-ов.

**5. Пересечения с планами.**

- `worfy-stuck-agents` (9/11, ждёт приёмки владельцем). Call log там — только запись. «Показ call log в UI worfy» —
  вне Epic-а (`.scratch/worfy-stuck-agents/spec.md:414`). Детектор циклов отложен, пока `loop-log` не покажет три случая
  (`.scratch/worfy-stuck-agents/spec.md:383-389`).
- `worfy-flight-recorder` (закрыт, 28/28) и `worfy-pipeline` (закрыт, 10/10) дали модель Stage и попыток.
- Кандидат без проверки из исследования конкурентов: счётчик раундов review на Ticket-е
  (`docs/research/2026-11-13-competitors/README.md:1112`).

**6. Риски.**

- Performance. Граф маленький. Раскладку ELK worfy уже считает в Web Worker (`docs/features/epic-frames.md:66-67`).
- Privacy. Вариант (а) показывает только Stages и имена. Вариант (б) с аргументами tools выходит за правило Work track
  «только имена» (`docs/features/work-track.md:186-187`).
- Windows. Модель Flight Recorder без ветки по платформе (`docs/features/flight-recorder.md:419-422`).
- Цена. Вызовов модели нет.

**7. Размер (оценка).** M: модель переходов по spans, сводка по Epic-у, вид, страница Feature. Вариант (б) с записью
состояний — ещё 1–2 Ticket-а.

## Agent Lanes

Где сейчас каждый агент: lane на агента, задачи растут до «сейчас», передачи и approvals на полосах.

**1. Сегодня.**

- Work track, lanes `by Session`: lane на Session, Subagent-ы — полоской под ней (`docs/features/work-track.md:107-119`;
  `src/renderer/work-track/Lanes.tsx`). Пара «похоже»: это история периода, не live (`mapping-worfy.md:170-171`).
- Run history live run-а: полосы растут до линии now (`docs/features/flight-recorder.md:230-236`;
  `src/renderer/flight-recorder/Timeline.tsx`).
- Subagent Nodes и Subagents rail: что идёт сейчас, без шкалы времени (`docs/features/sessions.md:639-650`;
  `src/renderer/canvas/nodes/SubagentNode.tsx`, `src/renderer/session/rail/SubagentsRail.tsx`).

**2. Данные, которые есть.**

- Модель Work track: факты `run`, `wave`, `turn`, `subagent`, `pr`, `ci`, `gate`, `ticket-status`, `wait`. Значение
  `end: null` значит «идёт до now» (`src/shared/work-track/facts.ts:13`, `:56-80`). Источники пишутся live, но вид не
  следит: он читает их при открытии и при смене периода (`docs/features/work-track.md:25-26`).
- Дерево Subagent-ов — live: main шлёт изменения не чаще раза в секунду на Session
  (`docs/features/sessions.md:713-718`). Поля — статус, начало, длительность, время записи файла
  (`src/shared/transcript/subagents.ts:141-172`). Поля «что делает сейчас» нет.
- Шаги Subagent-ов уже приходят в поток Session-а. SDK по умолчанию шлёт их `tool_use` и `tool_result` с
  `parent_tool_use_id` (`sdk.d.ts:1864-1869`). worfy их получает, fold отбрасывает (`src/renderer/session/fold.ts:6-8`).
- SDK шлёт `task_progress` с `last_tool_name` и `usage`: `total_tokens`, `tool_uses`, `duration_ms`
  (`sdk.d.ts:6023-6046`). worfy сводит его к `task_activity` с одним `taskId`
  (`src/shared/vendors/claude/events.ts:317-318`). Это событие в окно не идёт (`src/shared/agent/events.ts:332-337`).
- Строку «что делает сейчас» из последних событий уже строит Product Session, без модели
  (`src/renderer/session/advisor-status.ts:4-7`).
- Передачи: вызовы `Agent` и `SendMessage` в transcript-е Orchestrator-а, у Codex — `spawn_agent`, `send_message`,
  `followup_task` (`docs/features/flight-recorder.md:281`). Approvals: `permission_request` несёт `toolUseId`, и по нему
  видно, чей это вызов (`src/shared/agent/events.ts:100-114`).

**3. Данных нет — откуда взять.**

- Live-режима у Work track нет. Источник — тот же push, что у дерева Subagent-ов.
- Поля «сейчас» у Subagent-а нет. Источник — отброшенные `tool_use` с `parentToolUseId` или поля `task_progress`.
- Приходят ли в поток шаги background Subagent-ов — не проверено. Запасной источник — хвост файла
  `subagents/agent-<id>.jsonl`. Так Product Session читает хвосты своих агентов, раз в 5 с, пока открыт список
  (`src/renderer/session/agent-tails.ts:12-14`).
- У Codex Subagent-ы читаются из threads Codex, файла нет (`docs/features/sessions.md:634-637`).
- Summary одной строкой от модели: опция SDK `agentProgressSummaries` (`sdk.d.ts:2074-2082`). worfy её не включает.

**4. Где может жить.**

- Work track: Day с live-режимом, lane на агента.
- Раздел In work панели Project-а из черновика `worfy-project-panel`.
- Canvas: строка «сейчас» на Subagent Node и на Session Node.
- Subagents rail в Session view.

**5. Пересечения с планами.**

- `worfy-project-panel` (черновик принят 2026-12-03). In work — строки Ticket-ов с шагами Working → PR → Landing, в
  деталях «кто работает, состояние и время»
  (`docs/product/claude-projects-parity/drafts/worfy-project-panel.md:152-164`). Шагов агента там нет.
- Кандидаты без проверки (`docs/research/2026-11-13-competitors/README.md:675-677`): однострочный статус у каждой
  Session (`:719`) и timeline агентов с передачами (`:1121`).
- `worfy-work-track` закрыт (13/13).

**6. Риски.**

- Frames. Live lanes попадают под `test:frames` с пятью работающими Subagent-ами
  (`test/e2e/frame-budget.spec.ts:18-26`).
- Окно держит 5000 live-событий на Session (`src/renderer/session/store.ts:63`). Шаги Subagent-ов делят этот предел с
  главным потоком.
- Privacy. Строка «сейчас» несёт команды и имена файлов. Work track сегодня показывает только имена
  (`docs/features/work-track.md:186-187`).
- Цена. Строка из событий — без модели. `agentProgressSummaries` раз в ~30 с форкает разговор каждого работающего
  Subagent-а на его же модели (`sdk.d.ts:2074-2081`).
- Цена. Narrator Product Session ходит в Haiku не чаще раза в 30 с (`src/main/agent/narrator.ts:24-26`). Его расход Limits
  ledger не считает (`docs/features/flight-recorder.md:94-96`).
- Windows и Linked machine. Ответ про Subagent-ы должен влезть в одно сообщение Link, тексты режутся
  (`docs/features/sessions.md:677-680`). На Windows кадры не меряются (`test/e2e/frame-budget.spec.ts:44`).

**7. Размер (оценка).** S — строка «сейчас» на Subagent Node и в rail из событий, которые уже приходят. M — live lanes в
Work track с push и проверкой frames.

## Agent Sequence

Один run как sequence diagram: lifeline у вас, у каждого агента и tool; вызовы сплошные, ответы пунктиром; parallel и
retry — в рамках.

**1. Сегодня.** Пары нет (`mapping-worfy.md:866`). Ближе всего:

- Transcript: вызов tool строкой с галочкой или ошибкой, строки Subagent-ов, hooks, notices
  (`docs/features/transcripts-and-usage.md:11-16`; `src/renderer/session/Transcript.tsx`).
- Run history: lane Orchestrator-а с ходами и полосы агентов. Возврат к агенту через `SendMessage` — новая попытка
  (`docs/features/flight-recorder.md:136-146`, `:318-321`).

**2. Данные, которые есть.**

- Live и файл дают один формат — `AgentEvent` (`docs/features/transcripts-and-usage.md:56-58`). У строки из файла —
  время записи, у live-строки — время прихода (`src/renderer/session/fold.ts:3-4`).
- Lifeline «вы»: события `prompt`, ответы на permission и вопросы (`src/shared/agent/events.ts:137`, `:184`, `:191`).
- Lifeline агента: `text` и `thinking`. Lifeline tool: `tool_use` с `id` и `tool_result` с `toolUseId`
  (`src/shared/agent/events.ts:262-267`).
- Subagent: `parentToolUseId` у его шагов и событие `subagent` с `taskId` и `toolUseId`
  (`src/shared/agent/events.ts:299-323`).
- Файлы `<session>.jsonl` и `subagents/agent-<id>.jsonl` Claude Code пишет по ходу работы. worfy читает их хвостом в
  worker thread (`docs/features/flight-recorder.md:339-344`).
- Parallel виден по пересечению интервалов `tool_use` → `tool_result`. Retry — тот же tool после `isError`.

**3. Данных нет — откуда взять.**

- Нет модели «sequence одного хода»: границ хода, рамок parallel и retry. Это чистая функция над событиями, нового
  источника не нужно.
- У `tool_use` нет `messageId` (`src/shared/agent/events.ts:266`). Вызовы одного ответа модели узнаются только по
  времени. Источник — поле `message.id` у сообщения SDK.
- У Codex Subagent — отдельный thread. Flight Recorder читает его целиком, и каждое чтение может запустить процесс Codex
  (`docs/features/flight-recorder.md:302-310`).

**4. Где может жить.**

- Session view: переключатель Transcript | Sequence для одного хода.
- Detail panel Run history: sequence выбранного хода Orchestrator-а.
- Read-only view transcript-а Subagent-а.
- Focus mode tile.

**5. Пересечения с планами.** Epic-а и черновика нет. `worfy-stuck-agents` оставил «показ call log в UI worfy» вне Epic-а
(`.scratch/worfy-stuck-agents/spec.md:414`).

**6. Риски.**

- Объём. Session в fixture — 142 MB и 1700 Subagent-ов (`test/e2e/frame-budget.spec.ts:20`). Transcript рисует не больше
  250 строк вокруг видимой области (`docs/features/transcripts-and-usage.md:18-20`). Sequence нужен такой же предел.
- Privacy. Виден ввод tools. Он уже виден в transcript; нового выхода данных нет, если вид читает те же события.
- Windows. Claude Code там — `claude.exe`, события те же (`docs/features/sessions.md:488-491`). Отличий в данных не
  найдено.
- Цена. Вызовов модели нет.

**7. Размер (оценка).** M: модель хода, вид с окном по видимой области, Codex threads, страница Feature.

## Agent Loop

Run как ряд шагов (Plan, Build, QA, Review, Security); каждый возврат назад — дуга со счётом.

**1. Сегодня.** Stepper на карточке Ticket-а: точка на Stage, флаги `!` и `↺` (`docs/features/workflow.md:333-336`;
`src/renderer/pipeline/Stepper.tsx:182-185`). Пара «похоже» (`mapping-worfy.md:292-293`). В Run history — попытки `#2`,
`#3` на полосах Stage и агентов (`docs/features/flight-recorder.md:155-161`).

**2. Данные, которые есть.**

- Шаги — Stages Pipeline: Queued, Implementing, CI, Agent review, Human review, Check, Release, Gate & merge, Deploy,
  Closing, Done (`docs/features/workflow.md:351-363`).
- Возвраты в Autopilot run. Flight Recorder считает возврат на прежнюю Stage новой попыткой `#N` со ссылкой на причину
  (`src/shared/flight-recorder/spans.ts:252-257`).
- Повтор агента после REJECTED verifier-а, узкий раунд исправлений, повтор CI — тоже `#2`
  (`docs/features/flight-recorder.md:157`). Header считает `Retries` (`:65`). Вкладка Rounds показывает попытки
  Ticket-а (`:101-105`).
- Для открытого run-а это live.
- Вне run-а есть только текущая Stage и `rework: boolean` (`src/shared/workflow/pipeline.ts:239-240`, `:408`).

**3. Данных нет — откуда взять.**

- Нет счёта возвратов вне Autopilot run. Ручной Run wave не пишет journal и не попадает в Run history
  (`docs/features/autopilot.md:98-100`).
- Источник — те же GitHub (marks и CI на каждом head) и git log строки `Status:`, что читает Work track
  (`docs/features/work-track.md:209-219`).
- Отдельного ряда «шаги и дуги» в Run history нет. Нужен только вид: попытки уже посчитаны.

**4. Где может жить.**

- Run history: ряд шагов над строкой Ticket-а, дуги со счётом.
- Карточка Ticket-а: число у `↺`, например `↺2`.
- Pipeline board: счёт возвратов в шапке колонки.
- Focus mode Ticket-а.

**5. Пересечения с планами.**

- `worfy-flight-recorder` закрыт (28/28): модель попыток готова.
- Кандидат без проверки: предел раундов review и счётчик раундов на Ticket-е
  (`docs/research/2026-11-13-competitors/README.md:1112`).

**6. Риски.**

- Performance. Данных мало. Live run Flight Recorder уже проверяется в бюджете main (`docs/features/flight-recorder.md:446`).
- Privacy. Только имена Stage и причины.
- Windows. Модель без ветки по платформе (`docs/features/flight-recorder.md:419-422`).
- Цена. Без модели. Чтение GitHub для Ticket-ов вне run-а добавит вызовов `gh`. Flight Recorder держит ответ GitHub минуту
  (`docs/features/flight-recorder.md:233-234`).

**7. Размер (оценка).** S — дуги в Run history из готовых попыток. M — счёт на карточке для любого Ticket-а: нужен reader
истории Stage вне run-а.

## Agent Overlap Map и Conflict Radar

Одна тема в двух формах. Overlap Map — где сталкивается работа агентов разных людей. Conflict Radar — где сталкиваются
ветки параллельных агентов: строка на файл, колонка на агента.

**1. Сегодня.** Пары нет (`mapping-worfy.md:863-864`, `:871-872`). Ближе всего:

- PR inbox: при `mergeStateStatus` = `DIRTY` PR идёт в группу Needs a fix, есть кнопка Resolve conflicts
  (`docs/features/pr-inbox.md:102`; `src/main/github/inbox-groups.ts:119`). Это конфликт с базой, а не между двумя
  ветками агентов.
- Changes view: файлы Ticket-а против merge-base, с незакоммиченными (`docs/features/changes.md:12-18`, `:37-44`;
  `src/renderer/changes/FileTree.tsx`).

**2. Данные, которые есть.**

- Worktree и ветка каждого Ticket-а: `ticketWorktrees` (`src/main/workflow/reader.ts:678`).
- Файлы Ticket-а со статусом и +/−: `listChanges` (`src/main/changes/scopes.ts:240-241`). Читаются по запросу экрана,
  не live.
- `mergeable` и `mergeStateStatus` каждого PR из `gh` (`src/main/github/inbox.ts:89`, `:201-202`).
- Правки агента до commit-а: `tool_use` Edit и Write с путём, live. У Codex — `fileChange` с путями
  (`src/main/vendors/codex/items.ts:162-163`).
- Какой агент в каком worktree: сигналы Binding `claim`, `cwd`, `gitBranch` (`src/shared/binding/resolve.ts:71`).
- План: у Ticket-а есть раздел файлов. Правило Wave «общих файлов нет» сегодня проверяет человек или Orchestrator
  (`.scratch/worfy-plan-lint/spec.md:618`).

**3. Данных нет — откуда взять.**

- Нет проверки «две открытые ветки сталкиваются». `git merge-tree` в `src/` не вызывается.
- Дешёвый вариант — пересечение списков файлов из `listChanges`. Точный вариант — `git merge-tree --write-tree` попарно.
- По документации git, `merge-tree --write-tree` пишет объекты в базу объектов репозитория. Changes обещает ничего не
  писать в репозиторий (`docs/features/changes.md:1-5`). Его git runner пускает только список команд для чтения
  (`src/main/changes/git.ts:53-63`).
- Нет периодического пересчёта: Changes читает по запросу.
- Overlap между людьми: общего состояния для нескольких людей в worfy нет. Карта «команда на большом проекте» — не
  раньше E4 (`docs/roadmap.md:428-430`).

**4. Где может жить.**

- Pipeline board или Epic frame: badge «пересекается с 03» и линия между карточками, как стрелки Blocked by.
- Changes view: строка «эти файлы меняет и Ticket 05».
- PR inbox: рядом с Resolve conflicts.
- Новый вид: строка на файл, колонка на Ticket.

**5. Пересечения с планами.**

- Кандидат без проверки: hook Harness не чаще раза в 3 минуты делает `git merge-tree` против `origin/main` и попарно с
  ветками Wave (`docs/research/2026-11-13-competitors/README.md:709`).
- `worfy-pr-follow` закрыт (7/7): Resolve conflicts после `DIRTY`.
- `worfy-changes-view` (9/10, ждёт приёмки части 1). Часть 2 — живое обновление и Since my last look, Ticket-ов ещё нет
  (`.scratch/worfy-changes-view/spec.md:81-84`).
- `worfy-plan-lint` отложен владельцем 2026-11-28 (`.scratch/worfy-plan-lint/spec.md:3-6`).

**6. Риски.**

- Performance. git по каждому worktree на каждом шаге. Разбор ответа должен идти вне main thread: бюджет main — p99 50 ms
  (`test/contract/main-thread-budget.test.ts:9-11`).
- Windows. git for Windows печатает `worktree D:/a/b`, а пути main — `D:\a\b`. worfy сводит их к одному виду
  (`src/main/changes/subjects.ts:49-52`). Версию git на ПК владельца для `merge-tree --write-tree` не проверяли.
- Privacy. Только пути файлов.
- Цена. Без модели. `gh` расходует ту же квоту, что PR inbox.

**7. Размер (оценка).** M — Conflict Radar по своим Ticket-ам: пересечение файлов, попарный `merge-tree` вне main
thread, одно место показа. L и не раньше E4 — Overlap Map между людьми.

## Repo Map

Кодовая база как treemap: файл — плитка по числу строк; агенты ходят по файлам и красят то, что правят.

**1. Сегодня.** Пары нет (`mapping-worfy.md:900`). Ближе всего — дерево файлов Changes view одного Ticket-а
(`docs/features/changes.md:37-44`; `src/renderer/changes/FileTree.tsx`). Вида на весь репозиторий нет.

**2. Данные, которые есть.**

- Куда ходит агент. `tool_use` Read, Edit, Write, Grep и Glob несут путь во вводе, live. Шаги Subagent-ов — с
  `parentToolUseId` (`src/shared/agent/events.ts:266`). Те же записи есть в transcript-файлах.
- Codex: `fileChange` с путями. Чтение у Codex идёт shell-командами, пути там не отдельным полем
  (`src/main/vendors/codex/items.ts:160-163`).
- Что изменил Ticket: `listChanges` с +/− (`src/main/changes/scopes.ts:240-241`).
- Чей это агент: сигналы Binding (`src/shared/binding/resolve.ts:71`).

**3. Данных нет — откуда взять.**

- Нет списка всех файлов с размером. Git runner Changes пускает `ls-files` только в форме `--others --exclude-standard -z`
  (`src/main/changes/git.ts:59-63`). Источник — новая форма чтения: `git ls-files` или `git ls-tree -r -l` (размер в
  байтах). Число строк — отдельное чтение файлов.
- Нет раскладки treemap. В зависимостях нет ни chart-, ни treemap-библиотеки (`package.json`, раздел `dependencies`).
  Есть `elkjs` и `@xyflow/react`, они раскладывают графы.
- Нет модели «агент → текущий файл». Она считается из `tool_use`.
- Call log Harness не подходит: пути там — хэши (`harness/hooks/calls.mjs:20-22`).

**4. Где может жить.**

- Новый вид рядом с Runs.
- Changes view: переключатель Tree | Map.
- Focus mode tile.

**5. Пересечения с планами.** `worfy-changes-view`, часть 2: Last turn и diff Session-а
(`.scratch/worfy-changes-view/spec.md:81-84`). Других нет.

**6. Риски.**

- Размер. В этом репозитории 10 279 файлов под git (`git ls-files | wc -l` на main `2592c55aa`). Десять тысяч плиток —
  против `test:frames`, p99 16 ms при стриминге (`test/e2e/frame-budget.spec.ts:18-26`).
- Windows. `test:frames` там пропускается (`test/e2e/frame-budget.spec.ts:44`). Пути: Flight Recorder сравнивает их
  после `realpath`, с `/` и в нижнем регистре на Windows (`docs/features/flight-recorder.md:419-422`). Repo Map нужен тот
  же вид пути.
- Privacy. На экране вся структура репозитория. Локально это не утечка, но снимок экрана в Evidence или Guide её покажет.
- Цена. Без модели.

**7. Размер (оценка).** L: чтение дерева, подсчёт строк, раскладка, live-позиции агентов, бюджет кадров.

## Context Map

Что заполняет context window, как treemap: system prompt, tools, memory, files, chat; compaction их сжимает.

**1. Сегодня.** Context meter — кольцо с процентом до autocompact и tooltip с токенами
(`docs/features/sessions.md:393-398`; `src/renderer/session/composer/ContextMeter.tsx`). Строка
`Context compacted (auto) · 812K → 41K` в transcript (`docs/features/sessions.md:431-437`). В сравнении это частичная
пара и один из пяти главных пробелов (`mapping-worfy.md:62`, `:840-841`, `:873`).

**2. Данные, которые есть.**

- SDK `getContextUsage()` отвечает разбивкой: `categories` (имя, токены, цвет, `kind`), `memoryFiles`, `mcpTools`,
  `systemTools`, `systemPromptSections`, `agents`, `skills`, `messageBreakdown` с токенами по типам tools
  (`sdk.d.ts:3949-4043`).
- worfy спрашивает с `detail: 'summary'` (`src/main/vendors/claude/session.ts:622-636`). Этот режим не вызывает
  token-count API (`sdk.d.ts:3026-3033`).
- Из ответа worfy берёт пять чисел, разбивку отбрасывает (`src/shared/vendors/claude/events.ts:475-499`; схема —
  `src/shared/agent/events.ts:43-49`).
- Спрашивает после каждого `result` и каждой compaction (`src/shared/agent/events.ts:142-146`). Во время хода число не
  меняется: это данные «после».
- Codex даёт только итог и размер окна, без порога autocompact (`src/main/vendors/codex/items.ts:137-144`).

**3. Данных нет — откуда взять.**

- Нет разбивки в событии `context`. Источник уже приходит: нужно одно поле в схеме и в `contextUsageOf`.
- Нет обновления во время хода. Источник — тот же вызов чаще, например после каждого ответа модели. В режиме `summary`
  это без API.
- Нет контекста Subagent-ов: у каждого своё окно. Есть только `usage.total_tokens` в `task_progress`
  (`sdk.d.ts:6033-6037`), и worfy его отбрасывает (`src/shared/vendors/claude/events.ts:317-318`).
- У Codex разбивки нет: адаптер worfy получает только итог.

**4. Где может жить.**

- Popover у кольца context meter в Session view.
- Session Node: полоса вместо кольца.
- Вкладка Context панели Project-а из черновика `worfy-project-panel`. Там уже есть список инструкций агентов с размером
  (`docs/product/claude-projects-parity/drafts/worfy-project-panel.md:166-168`).

**5. Пересечения с планами.**

- `worfy-project-panel`, вкладка Context (черновик принят 2026-12-03).
- `worfy-limits-ledger` (12/13, ждёт приёмки владельцем): вкладка Cache losses, compaction среди причин
  (`docs/features/work-track.md:80-81`).
- `worfy-memory` (6/7, ждёт приёмки владельцем): размер индекса Claude memory.

**6. Риски.**

- Performance. Одно событие на ход.
- Privacy. На экране пути memory files, имена MCP tools и skills. Содержимое файлов не идёт.
- Windows. SDK один на обеих системах, разницы не найдено. Разрыв есть по Vendor-у: у Codex карты не будет.
- Цена. `summary` — без API. `full` считает каждую категорию через token-count API (`sdk.d.ts:3030-3032`).

**7. Размер (оценка).** S — разбивка в событии и popover у кольца для Claude Code. M — с обновлением во время хода и
окнами Subagent-ов.

## Agent Recap

Что агенты сделали, пока вас не было: ночь маленьким графиком с пиком на событие, ниже — что ждёт вас, что упало и что
готово, с действием прямо на карточке.

**1. Сегодня.** Assistant (`docs/features/assistant.md:79-167`; `src/renderer/shell/sidebar/AssistantSection.tsx`,
`src/renderer/assistant/`):

- Summary: счётчики за 16 часов — пришло, сделано само, остановленные run-ы, ждёт; утренний текст; By Project; What to
  take first (`docs/features/assistant.md:143-146`).
- Waits: Needs you now, Waiting, Proposals, Snoozed; кнопки Open, Prepare, Snooze и Dismiss на item-е
  (`docs/features/assistant.md:90-115`).
- Journal: «время · кто · что · caused by» (`docs/features/assistant.md:148-150`).
- Пара «похоже»: графика ночи нет (`mapping-worfy.md:549-550`). Ещё есть toast остановки run-а с `N done, M blocked`
  (`docs/features/flight-recorder.md:23-28`).

**2. Данные, которые есть.**

- Счётчики Summary main считает без модели (`src/shared/assistant/window.ts:143-167`;
  `src/main/assistant/window/view.ts:498-523`).
- У item-а есть время первого и последнего события и число склеенных событий
  (`src/shared/assistant/attention.ts:98-114`). Время каждого события внутри item-а не хранится.
- События ночи с временем есть в Work track: ходы Session-ов, Subagent-ы, Wave-ы, gate runs, merged PR, CI runs, смены
  `Status:` (`docs/features/work-track.md:209-219`).
- Journals Autopilot: каждая строка с `at`, остановка с причиной (`docs/features/autopilot.md:417-454`).
- Утренний текст Assistant пишет сам, на утреннем пробуждении (`docs/features/assistant.md:143-146`).

**3. Данных нет — откуда взять.**

- Нет одного ряда событий ночи с временем. Work track, items Assistant-а и journals — три разные модели. Источник —
  склейка в main.
- Нет графика: графиков в worfy нет совсем (`mapping-worfy.md:915`).
- Нет блока «что упало» целиком. Сегодня это разные items: run-stopped, красный CI main, ошибка Session-а
  (`docs/features/assistant.md:184-190`).

**4. Где может жить.**

- Вкладка Summary Assistant-а: график над счётчиками.
- Панель Project-а: Needs you и Results из черновиков `worfy-project-panel` и `worfy-results`.
- Work track, Day: «пока вас не было».
- Toast остановки run-а.

**5. Пересечения с планами.**

- `worfy-assistant` (26/27): осталась приёмка владельцем и, через две недели, отчёт советника по счётчикам
  (`epic-status`, ticket 20).
- `worfy-results` (черновик принят 2026-12-04): Results с превью и строкой «12 Code stories since yesterday →»
  (`docs/product/claude-projects-parity/drafts/worfy-results.md:53-56`).
- `worfy-project-panel` (черновик принят 2026-12-03): раздел Needs you.
- Кандидаты без проверки: «пересказ Since you looked» (`docs/research/2026-11-13-competitors/README.md:719`) и «что было
  ночью одним экраном» (`:1121`).

**6. Риски.**

- Performance. Первое чтение Month у Work track — около 12 с на transcripts и около 50 с на GitHub
  (`docs/features/work-track.md:243-244`). Ночь — это Day, но чтение всё равно должно идти в фоне.
- Privacy. Тексты Slack и Jira Assistant держит как данные, не как инструкции (`docs/features/assistant.md:101-102`).
  График несёт только счёт и время.
- Windows и Linked machine. Linked machine видит items другой Machine только read-only, без кнопок
  (`docs/features/assistant.md:171-180`).
- Цена. Summary сегодня без модели (`docs/features/assistant.md:209-215`). График тоже может обойтись без неё.

**7. Размер (оценка).** M: склейка источников в main, график, блок «что упало», место в Summary. Пересекается с
`worfy-results`; решать стоит вместе.

## Что не проверено

- worfy не запускали, экраны не смотрели. Всё — по коду и страницам `docs/features/*.md` на main `2592c55aa`.
- Компоненты affectUI взяты по однострочным описаниям из брифа. Их страницы не открывали.
- Заполняет ли `getContextUsage({ detail: 'summary' })` все поля разбивки, не проверено. Прочитаны только типы SDK.
- Приходят ли в поток Session-а `tool_use` background Subagent-ов, по типам SDK не ясно.
- Цену `agentProgressSummaries` не замеряли. SDK пишет только, что она «typically minimal».
- `git merge-tree --write-tree` не запускали. Что он пишет объекты — по документации git. Версию git на ПК владельца не
  смотрели.
- Время подсчёта строк для 10 тысяч файлов не замеряли.
- У Codex прочитан только адаптер worfy (`src/main/vendors/codex/items.ts`), не весь протокол app-server.
- Размеры — оценка по числу частей (модель, reader, вид, страница Feature), а не по нарезанным Ticket-ам.
