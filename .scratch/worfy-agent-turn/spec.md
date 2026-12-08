# worfy-agent-turn: ход агента — что было внутри и куда ушло время

Status: принят владельцем 2026-12-04 из черновика Product Session
[docs/product/affectui/drafts/worfy-agent-turn.md](../../docs/product/affectui/drafts/worfy-agent-turn.md): «принимаю».
Вид — вариант A [прототипа](../../docs/product/affectui/prototype-agent-turn.html), переделанный под новую единицу хода
и читаемость; владелец: «да прототип норм / берем все три».
Critic: [docs/product/critic/worfy-agent-turn-2026-12-04.md](../../docs/product/critic/worfy-agent-turn-2026-12-04.md) —
Reorder; владелец принял все три возражения («да»), правки внесены ниже: Ticket-ы 1 и 6 ждут `worfy-agent-activity/05`,
parallel — только по пересечению интервалов, окно строк — отдельный Ticket 3. Стало 13 Ticket-ов в 7 волнах.
Source: тема [affectui](../../docs/product/affectui/map.md), решения владельца 2026-12-04: отладка тремя Epic-ами,
второй — ход агента («Да»); ответы на вопросы черновика — в разделе «Решения владельца». Факты —
[notes/fit-agent-turn.md](../../docs/product/affectui/notes/fit-agent-turn.md) (main `ed2d9ecff`, замер по
transcript-ам этого Project-а) и [notes/fit-live-work.md](../../docs/product/affectui/notes/fit-live-work.md), разделы
Agent Sequence, Agent State Machine и Agent Lanes. Spike Ticket 01 Epic-а `worfy-agent-activity` (#2607): откуда
приходят шаги Subagent-ов. Образцы affectUI — Agent Sequence, Agent State Machine, Agent Lanes: от них берутся только
вид и идея, код не берётся. Просьба Product Session
[для Orchestrator-а](../../docs/product/affectui/для-orchestrator-а-worfy-agent-turn.md). Номера строк в тексте ниже —
по main `ed2d9ecff`; перенос — на main `032f0636a`, где часть строк сдвинулась: Ticket-ы называют их по `032f0636a`.
Ticket-ы: Epic `worfy-agent-turn`, 13 Ticket-ов в 7 Wave-ах, `issues/01`–`issues/13`, нумерация с `01`. Шапка —
`Type:` / `Status:` / `Blocked by:` / `Source:`. Порядок — раздел «Волны». `Blocked by:` держит только номера своего
Epic-а (`harness/bin/TICKETS.md`, «Blocked by»), поэтому связь с `worfy-agent-activity/05` записана словами после
номеров. Этот Ticket закрыт 2026-12-04 (PR #2624), так что Ticket 01 идёт в Wave 1, а Ticket 04 — в Wave 2, без сдвига
из раздела «Волны». Когда начинать Epic, решает владелец.

Слова:

- **Ход** — всё, что Session сделала от сообщения человека до его следующего сообщения. Так ход считает Continuity
  (`src/main/agent/continuity.ts:78-80`). На экране ход назван по сообщению: `Prompt 5 of 6`.
- **Раздел** — один ход Claude Code внутри хода: от сообщения человека или от отчёта Subagent-а до события `result`.
  Так Run history называет ход Orchestrator-а (`src/shared/flight-recorder/from-transcript.ts:24-25`). На экране —
  `Turn 2 · report from Explore`.
- **Sequence** — вид хода как sequence diagram: вертикальная линия (lifeline) у человека, агента, каждого Subagent-а и
  каждого tool; вызовы и ответы — стрелки между ними.
- **Журнал состояний** — файл worfy на каждую Session: смены состояния, ожидания ответа человека и итог каждого
  раздела. Текста в нём нет.
- **Live Work track** — Work track, который следит за работой, пока открыт.

## Проблема

Цель тем affectUI, слова владельца: показать скрытую работу агентов и помочь отлаживать workflow. «Пока агенты
думают, то смотреть ему не на что».

Что видно сейчас:

- **Transcript — плоский список.** Вызов tool — строка с галочкой или ошибкой
  (`docs/features/transcripts-and-usage.md:11-16`). Не видно, сколько длился каждый вызов и куда ушло время, что шло
  параллельно, где агент повторял tool после ошибки, что делали Subagent-ы.
- **Subagent-ы почти все background.** Это 1122 из 1128 запусков. 824 из 1096 закончили после хода Claude Code,
  который их запустил, а 232 — после следующего сообщения человека ([факты](../../docs/product/affectui/notes/fit-agent-turn.md), раздел 8). В
  transcript-е родителя от их работы две строки: запуск и отчёт.
- **Run history внутрь хода не заходит.** Он показывает ходы Orchestrator-а и полосы агентов, и только у Autopilot run.
  Transcript он открывает с конца, к ходу не прокручивает (`src/renderer/flight-recorder/DetailPanel.tsx:304-313`,
  `src/renderer/session/navigation.ts:20-28`).
- **Смены состояния Session нигде не пишутся.** В файле transcript-а нет длительности ожидания permission, событий
  `status` и итога хода (`src/shared/transcript/parse.ts`). Решение по permission и кто ответил в файле есть, поле
  `permissionDecision`, но времени ожидания нет. Поэтому у старого хода ожидание человека сливается с вызовом tool:
  `git push`, который 25 минут ждал ответа, выглядит как завис git.
- **Work track за работой не следит.** Он читает данные при открытии и при смене периода
  (`docs/features/work-track.md:25-26`). У волны, запущенной вручную, нет journal и Run history
  (`docs/features/autopilot.md:98-100`), так что live-вида по времени у неё нет совсем.

## Решение

1. **Переключатель `Transcript | Sequence`** в шапке Session view и в read-only view Subagent-а. Sequence показывает
   один ход.
2. **Ход — от сообщения человека до следующего.** Выбор хода: `‹ Prompt 5 of 6 · 3 turns ›`. Внутри — разделы по ходам
   Claude Code: `Turn 1 · you`, `Turn 2 · report from Explore`. Раздел сворачивается в строку с длительностью и числом
   шагов.
3. **Вид — sequence diagram, вариант A [прототипа](../../docs/product/affectui/prototype-agent-turn.html).**
   - Lifeline-ы: You, Agent, каждый Subagent, каждый tool, который в ходе вызывался.
   - Вызов — сплошная стрелка. Имя tool — цветной chip. Аргумент — моноширинным шрифтом: у файла имя жирным и папка
     бледно, у команды программа жирным.
   - Короткий удачный ответ — `✓ 0.4 s` на строке вызова. Отдельная пунктирная стрелка — у ошибки, у вызова от 10 с, у
     отчёта Subagent-а и у ожидания человека.
   - Parallel-вызовы — в рамке `parallel ×3`. Повтор после ошибки — в рамке `retry ×3`.
   - Lifeline Subagent-а — от запуска до отчёта. Отчёт — стрелка к Agent, с неё начинается следующий раздел. Subagent,
     который закончил после следующего сообщения, идёт за конец хода пунктиром с отметкой.
   - Compaction — полоса через все lifeline-ы.
   - Над схемой — полоса «Where time went»: tools, модель, Subagent-ы, ожидание тебя, compaction.
   - Щелчок по шагу — панель: tool, аргумент, начало, длительность, первая строка результата или ошибки, «Show in
     Transcript».
4. **Live.** Идущий ход растёт на глазах: новые вызовы, шаги background Subagent-ов, ожидание тебя, строка статуса в
   конце. Шаги background Subagent-ов приходят в поток Session, и после конца хода Claude Code тоже (spike #2607).
5. **Старый ход** собирается из файлов: transcript Session и файлы её Subagent-ов. Длительность вызова — по времени
   строк, токены — по usage ответов.
6. **Журнал состояний.** На каждую Session worfy пишет в свою папку данных:
   - смену состояния и время;
   - ожидание ответа человека: начало, конец и `toolUseId` вызова;
   - `status` requesting и compacting;
   - итог каждого раздела из `result`.

   Текста в журнале нет. Решений по permission тоже нет: они уже в transcript-е, а ADR-0005 запрещает копировать то, что
   записано там (`docs/adr/0005-worfy-own-state-inventory.md:5`). С журналом старый ход показывает ожидание тебя отдельно
   от вызова, а раздел — свои цифры.
7. **Входы.** Кроме переключателя:
   - Run history, вкладка Links: Sequence открывается на ходе с выбранным ходом Orchestrator-а или агента и
     прокручивается к его разделу;
   - Work track, Span panel хода Session или Subagent-а: кнопка «Open in Sequence».
8. **Live Work track.** Day и Week, в которые входит «сейчас», следят за работой: дорожки растут до линии «сейчас»,
   новые Session-ы и Subagent-ы появляются сами. На дорожках Session — ожидание тебя (штриховка) и ошибки из журнала.
   Текст — только имена, как сейчас (`docs/features/work-track.md:186-187`).
9. **Без вызовов модели.**

## Решения владельца

2026-12-04:

- Отладка — три Epic-а, второй — ход агента: «Да». Agent State Machine делится: Ticket и его Stages — в
  `worfy-ticket-path`, Session и её состояния — здесь: «Да».
- Единица — ход одной Session с её Subagent-ами; переключатель Transcript | Sequence в Session view и в view
  Subagent-а; вход из Run history; только события, которые worfy уже получает, без модели: «Да».
- Смены состояния Session записывать, без текста tools; вид — полоса и цифры на ходе, без диаграммы состояний: «да,
  согласен».
- Agent Lanes — это live-режим Work track, и он в этом Epic-е: «Добавляем лайв режим в work track». Совет отложить
  его отклонён.
- Ход — от сообщения человека до следующего, ходы Claude Code внутри — разделами, Subagent-ы — до своего конца:
  «вопрос 4 - да». Причина вопроса — факты о background Subagent-ах в разделе «Проблема».
- Вид — вариант A, sequence diagram: «вариант А самый подходящий, но можно сделать читаемей. Например названия файлов
  или команд от названий инструментов выделять».
- Читаемость по переделанному прототипу — chip tool и моноширинный аргумент, ответ на строке вызова, полоса «Where time
  went» над схемой: «да прототип норм / берем все три».
- Критику отдать: «да». Все три его возражения приняты: «да», «да», «да».

## Решено советником

Владелец может отменить любое из этих решений.

- **Граница хода — правило worfy**: ход начинает сообщение человека, как у Continuity. В файле Claude Code сам
  помечает ходы полями `turnOrigin`, `turnPosition` и `promptId`, но это внутренний формат без документации
  ([факты](../../docs/product/affectui/notes/fit-agent-turn.md), раздел 1). Эти поля — только сверка, когда они есть.
- **Parallel** — только вызовы, чьи интервалы «вызов → результат» пересекаются (возражение 2 критика, принято). Общий
  `messageId` значит «один ответ модели», а не «одновременно»: у 2677 из 3591 ответов с двумя и больше вызовами
  вызовы шли друг за другом, между ними — время модели. По `messageId` вызовы только группируются как один ответ.
  `tool_use` получает поле `messageId`: worfy его уже читает, но в `tool_use` не кладёт
  (`src/shared/vendors/claude/events.ts:331`, `:339-342`).
- **Retry** — тот же tool с тем же главным аргументом сразу после ошибки.
- **Объём.**
  - Модель хода собирает worker индекса transcript-ов, а не main thread (ADR-0116, пункт 7,
    `docs/adr/0116-main-thread-budget.md:69-72`). В renderer уходит готовая модель, не события.
  - Рисуются строки около видимой области, не больше 250, как у Transcript (`src/renderer/session/fold.ts:306-315`).
  - Повторы подряд сворачиваются (`Read ×14`), разделы сворачиваются.
  - Почему так: самый большой ход замера — 5638 вызовов с шагами Subagent-ов, больше 11 000 событий, а окно Session
    держит 5000 (`src/renderer/session/store.ts:63`). Файлы Subagent-ов одного хода — до 72 MB.
- **Журнал.**
  - Файл `<WORFY_DATA_DIR>/session-states/<sessionId>.jsonl`, по образцу `guard-log`
    (`src/main/agent/guard-log.ts:1-4`).
  - Пишет observer реестра Session-ов (`src/main/agent/session/registry.ts:96-99`), один для Claude Code и Codex.
  - Хранение — 35 дней, как `usage-index` (ADR-0005, Amendment 2026-12-01). Объём — около 1,5 MB в неделю на этот
    Project, оценка.
  - Цена раздела — прирост `costUsd` с прошлого `result`: `result.costUsd` — нарастающий итог процесса
    (`src/main/agent/turn-cost.ts:16-18`).
- **Codex.**
  - Live: свои вызовы, `result`, шаги Subagent-ов из notification-ов app-server-а с `threadId` Subagent-а (spike #2607).
  - Старый ход — только по запросу человека, коротким `codex app-server`, как у Flight Recorder
    (`src/main/vendors/codex/history.ts:1-4`). Начало, конец и длительность хода Codex worfy сейчас выбрасывает
    (`history.ts:176-192`), их нужно вернуть.
  - Transcript-а Subagent-а Codex нет (`src/main/vendors/codex/subagents.ts:16`). В старом ходе Subagent Codex — одна
    полоса без шагов.
- **Шапка.** Session view — 44 px, одна строка, `overflow: hidden` (`src/renderer/session/session.css:26-38`).
  Переключатель — `SegmentedControl` (`src/renderer/theme/primitives.tsx:76`), справа рядом с Hide tools. В режиме
  Sequence Hide tools скрыт. Ширину при окне по умолчанию проверяет Ticket вида.
- **Privacy.** Sequence читает те же замаскированные события, что Transcript, нового выхода данных нет
  (`.scratch/worfy-prompt-privacy/spec.md:209-212`). Журнал — без текста («Журналы worfy пишут только замаскированный
  текст», `spec.md:229`). Work track — только имена.
- **Live Work track.**
  - Пересчёт не чаще раза в 5 с, когда вырос transcript или journal. Индекс transcript-ов уже слышит изменения файлов и
    дочитывает только новое (`docs/features/work-track.md:203-207`).
  - GitHub — раз в минуту, его ответ и так кешируется на минуту.
  - Ticket status из git — при изменении файла Ticket-а, не чаще раза в минуту.
  - Так же live работает Run history (`docs/features/flight-recorder.md:230-236`).
  - Month не следит: там ячейки по дням.
  - Пересчёт не сбивает раскрытые Session-ы и прокрутку. Линия «сейчас» держится в кадре, пока человек не прокрутил
    в сторону.
- **Тишина агента.** События `alive` и `quiet` Epic-а `worfy-stuck-agents` (`src/shared/agent/events.ts:338-350`) дают
  отметку `quiet N min` на lifeline Agent.

## Истории пользователя

1. Как владелец, я открываю ход, который шёл 40 минут, и вижу: 25 из них `git push` ждал моего ответа, а не висел.
2. Как владелец, я вижу, что агент трижды подряд прогонял один test после ошибки, и сколько времени на это ушло.
3. Как владелец, я вижу, что делали Subagent-ы, запущенные в ходе, даже если они закончили после моего следующего
   сообщения.
4. Как владелец, я из Run history попадаю сразу на нужный ход Orchestrator-а и на его раздел.
5. Как владелец, в волне, запущенной вручную, я держу открытым Work track за сегодня. Я вижу, как растут дорожки
   агентов, кто ждёт моего ответа и где ошибка.
6. Как владелец, на идущем ходе я вижу, как появляются вызовы и шаги background Subagent-ов.
7. Как пользователь Codex Session, я вижу её ходы так же. В старых ходах Subagent Codex — одна полоса без шагов.
8. Как владелец, я по полосе «Where time went» сразу вижу, чего в ходе больше: работы tools, модели, Subagent-ов или
   ожидания меня.

## Решения по реализации

- **Модель хода** — чистая функция над `AgentEvent`. Live и файл дают один формат
  (`docs/features/transcripts-and-usage.md:56-58`). В модели: ход, разделы, вызовы с началом и концом, группы
  parallel, цепочки retry, запуски и отчёты Subagent-ов, ожидания из журнала.
- **Parser** берёт `messageId` и usage ответов ([факты](../../docs/product/affectui/notes/fit-agent-turn.md), разделы 1 и 2).
- **Worker индекса** собирает старый ход из файлов Session и её Subagent-ов. Файл Subagent-а называет `agentId` в
  результате `Agent` (`src/shared/transcript/parse.ts:126-144`). Место хода в файле ищется делением файла пополам по
  времени, как у Run history (`src/main/flight-recorder/wave-prompts.ts:5-7`). Push в renderer — не чаще раза в секунду.
- **Live-ход** обновляется по событиям потока. Шаги Subagent-ов — из списка шагов на Subagent, который
  `worfy-agent-activity/05` держит вне окна в 5000 событий. Для открытого Sequence этот список держит все шаги
  текущего хода, с пределом и сворачиванием повторов (возражение 1 критика, принято).
- **Вид** — свой компонент на токенах worfy. Окно строк — `rowWindow` из `fold.ts` (`:327-346`). Измерение высот
  строк сейчас живёт внутри компонента Transcript (`Transcript.tsx:864` на main); его выносит в общий модуль
  отдельный Ticket 3 до вида.
- **`OpenedSession`** получает ход: время начала или id сообщения (`src/renderer/session/navigation.ts:20-28`).
- **Журнал** пишет observer реестра. Файл на Session, хранение 35 дней, чистка при старте worfy.
- **Work track** получает обновления push-ем по сигналу индекса и journal-ов. Дорожки пересобирают те же чистые
  `lanesBySession` и `lanesByEpic` (`src/shared/work-track/lanes.ts`).

## Решения по test-ам

- **Unit.** Модель хода на fixtures: разделы от отчётов, Subagent после следующего сообщения, parallel по пересечению
  интервалов, два вызова одного ответа один за другим (не parallel), retry, compaction, ожидание из журнала, ход без
  вызовов, ход Codex.
- **Contract.** Parser: `messageId`, usage, граница хода. Worker-чтение хода из файлов с Subagent-ами. Журнал: запись,
  хранение, нет текста. Work track push: не чаще раза в 5 с, GitHub раз в минуту.
- **Component.** Sequence: chip и аргумент, компактный ответ, рамки, сворачивание разделов, панель шага, переключатель.
- **e2e на fake agent.**
  - Session view → Sequence → live-ход с background Subagent-ом и ожиданием permission.
  - Run history → Links → Sequence на нужном разделе.
  - Work track Day live.

  Fake agent даёт каждому вызову свой ответ (`src/main/agent/fake-query.ts:492`), для parallel-вызовов его script
  нужно поправить.
- **Бюджеты.**
  - `test:frames`: Sequence на ходе с 5638 вызовами; live-ход с пятью работающими Subagent-ами; Work track Day live.
    Сейчас сценарий кадров Session view не открывает (`test/e2e/frame-budget.spec.ts:201-203`).
  - Main thread: worker-чтение хода не блокирует main (ADR-0116).

## Не в этом Epic-е

- Linked machine: Sequence и live Work track. Модель хода идёт по Link одним ответом, его размер на большом ходе не
  измерен.
- Диаграмма состояний Session. Граф для пути Ticket-а владелец отклонил, состояния здесь — полосой и цифрами.
- Строка статуса с командами и файлами в Work track: там только имена.
- Live-режим Month в Work track.
- Шаги Subagent-ов Codex в старых ходах: их transcript-а нет.
- Call log Harness в UI. `worfy-stuck-agents` оставил его вне своего Epic-а (`.scratch/worfy-stuck-agents/spec.md:414`),
  Sequence показывает те же вызовы из transcript-а.
- Summary хода от модели.
- Conflict Radar — третий Epic отладки.

## Ticket-ы (черновая нарезка)

1. **Модель хода и parser.** `messageId` у `tool_use`, usage ответов, граница хода по правилу Continuity. Чистая
   функция: ход, разделы, вызовы, parallel, retry, запуск и отчёт Subagent-а. Blocked by: `worfy-agent-activity/05` —
   там Bash-вызов Subagent-а (`task_type: local_bash`) перестаёт быть строкой Subagent-а.
2. **Журнал состояний.** Observer реестра, файл на Session, хранение 35 дней, Claude Code и Codex. ADR-0005
   Amendment. Blocked by: —.
3. **Окно строк — общий модуль.** Измерение высот строк выносится из `Transcript.tsx` (`:864` на main) в модуль,
   который возьмёт и Sequence. Transcript без видимых изменений, его test-ы зелёные (возражение 3 критика, принято).
   Blocked by: —.
4. **Чтение старого хода в worker** из файлов Session и её Subagent-ов: место хода по времени, push. Codex — по
   запросу через `codex app-server`, с временами хода. Blocked by: 1.
5. **Вид Sequence** в Session view и read-only view Subagent-а: переключатель, выбор хода, разделы, lifeline-ы, chip и
   аргумент, компактные ответы, рамки, панель шага, «Show in Transcript». Blocked by: 3, 4.
6. **Live-ход:** растёт по событиям, шаги background Subagent-ов из потока, ожидание тебя live, строка статуса в конце.
   Шаги Subagent-ов берёт из списка шагов на Subagent, который строит `worfy-agent-activity/05`, и расширяет его до
   всех шагов хода; своего списка не строит. Blocked by: 5, `worfy-agent-activity/05`.
7. **Время на ходе:** полоса «Where time went», ожидания и compaction из журнала, цифры раздела, отметка тишины.
   Blocked by: 2, 5.
8. **Входы:** ход в `OpenedSession`; Run history → Links и Work track → Span panel открывают Sequence на разделе.
   Blocked by: 5.
9. **Live Work track, service:** push по сигналу индекса и journal-ов, GitHub раз в минуту, Ticket status из git при
   изменении. Blocked by: —.
10. **Live Work track, вид:** дорожки до «сейчас», новые Session-ы и Subagent-ы, ожидания и ошибки из журнала,
    прокрутка. Blocked by: 2, 9.
11. **Бюджеты:** `test:frames` — Sequence на большом ходе, live-ход с пятью Subagent-ами, Work track Day live; main
    thread. Blocked by: 6, 7, 10.
12. **Feature pages EN и RU** (Transcripts and usage, Sessions, Flight Recorder, Work track, Storage and diagnostics),
    термин глоссария, статья Guide. Blocked by: 7, 8, 11.
13. **Приёмка владельцем.** Blocked by: 12.

## Волны

| Wave | Ticket-ы | Что можно показать |
|---|---|---|
| 1 | 1, 2, 3, 9 | модель хода на fixtures; журнал пишется; Transcript на общем окне строк, без видимых изменений; service Work track шлёт обновления |
| 2 | 4, 10 | старый ход из файлов; Work track следит за работой, с ожиданиями |
| 3 | 5 | Sequence в Session view |
| 4 | 6, 7, 8 | live-ход; время на ходе; входы из Run history и Work track |
| 5 | 11 | бюджеты |
| 6 | 12 | документация |
| 7 | 13 | приёмка |

Ticket 1 стартует, когда закрыт `worfy-agent-activity/05`. Если он ещё открыт, первая волна идёт без Ticket-а 1, а
Ticket 1 и Ticket 4 сдвигаются на волну позже.

## Риски

- **Объём.** Ход — до 5638 вызовов, файлы Subagent-ов — до 72 MB на ход. Мера: worker, готовая модель, окно строк,
  сворачивание.
- **Внутренний формат Claude Code.** `turnOrigin`, `turnPosition`, `promptId` и `permissionDecision` без документации,
  и неизвестно, останутся ли после версии 2.1.332. Мера: основа — правило worfy, поля — только сверка; test-ы на
  fixture-ах и без этих полей.
- **Шапка Session view** — 44 px с `overflow: hidden`. Мера: ширину проверяет Ticket 5.
- **Переделка Transcript.** Общее окно строк меняет вид, которым пользуется каждая Session. Мера: отдельный Ticket 3
  в первой волне, Transcript без видимых изменений.
- **Кадры.** Live-ход и live Work track — новые сценарии `test:frames`. На Windows кадры не меряются
  (`test/e2e/frame-budget.spec.ts:44`).
- **Журнал — новое хранилище.** Мера: строка в ADR-0005, хранение 35 дней, без текста.
- **Codex.** Старый ход стоит запуска процесса. Мера: только по запросу человека.
- **Связь с `worfy-agent-activity`.** Тот Epic уже идёт: Ticket-ы 01, 02 и 07 в main. По правилу владельца связь
  добавляет Epic, что идёт вторым, то есть этот. Строка статуса в конце live-хода — из модуля Ticket-а 02 (#2603).
  Ticket-ы 1 и 6 ждут открытый `worfy-agent-activity/05`: список шагов на Subagent и разбор `local_bash`. Если 05 ещё
  открыт, когда начнётся этот Epic, первая волна идёт без Ticket-а 1.
- **Ручная волна без Run history.** У неё нет входа из Run history. Мера: входы из Session view и из Work track.

## Как поймём, что работает

- Владелец открывает длинный ход Orchestrator-а и за минуту находит, куда ушло время.
- В волне, запущенной вручную, владелец видит в Work track, кто из агентов ждёт его ответа.
- Перестали ли жаловаться пользователи, проверяет владелец: аналитики нет.

## Готово, когда

Ticket-ы 1–13 закрыты, gate зелёный, `test:perf` и `test:frames` в бюджете, владелец принял.

## Вопросы владельцу

1. ~~Читаемость A и полоса «Where time went»: подходят ли по переделанному прототипу?~~ Ответ 2026-12-04: «да прототип
   норм / берем все три».
2. ~~Отдать ли черновик критику до приёмки?~~ Ответ 2026-12-04: «да». Вердикт Reorder, все три возражения приняты
   («да»), см. Status.
