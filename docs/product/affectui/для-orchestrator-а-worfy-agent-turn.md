# Для Orchestrator-а: черновик `worfy-agent-turn` — в Epic

Решение владельца 2026-12-04, тема `affectui`: «принимаю». Перед приёмкой черновик разобрал критик:
[разбор](../critic/worfy-agent-turn-2026-12-04.md), вердикт Reorder. Владелец принял все три возражения, правки внесены
в [черновик](drafts/worfy-agent-turn.md).

## Что сделать

1. Перенести черновик в `.scratch/worfy-agent-turn/spec.md` и нарезать 13 Ticket-ов `issues/01`–`issues/13`. Номера,
   `Blocked by:` и волны взять из разделов «Ticket-ы» и «Волны» черновика. В самом черновике поставить строку
   «Moved to» под заголовком.
2. **Место в очереди решает владелец.** Когда начинать, спросить его.
3. **ADR называет Ticket 2.** Журнал состояний — новое хранилище worfy, ему нужна строка в ADR-0005: путь
   `<WORFY_DATA_DIR>/session-states/<sessionId>.jsonl`, без текста, хранение 35 дней. Implementer пишет Amendment,
   только если его бриф это называет, поэтому бриф Ticket-а 2 должен назвать Amendment ADR-0005.

## Связи с другими Epic-ами

- **`worfy-agent-activity`** уже идёт: Ticket-ы 01, 02 и 07 в main. По правилу владельца связь добавляет Epic, что
  идёт вторым, — этот.
  - Ticket-ы 1 и 6 — `Blocked by: worfy-agent-activity/05`. Там список шагов на Subagent вне окна в 5000 событий и
    разбор `task_type: local_bash`: Bash-вызов Subagent-а перестаёт быть строкой Subagent-а
    (`.scratch/worfy-agent-activity/issues/05-шаги-subagent-а-в-session-view.md`, пункты 3 и 5).
  - Ticket 6 расширяет этот список до всех шагов хода, своего не строит.
  - Строка статуса в конце live-хода — из модуля Ticket-а 02 (#2603).
- **`worfy-stuck-agents`**: события `alive` и `quiet` (`src/shared/agent/events.ts:338-350`) дают отметку тишины на
  lifeline Agent, Ticket 7.
- **`worfy-prompt-privacy`**: Sequence читает те же замаскированные события, что Transcript
  (`.scratch/worfy-prompt-privacy/spec.md:209-212`). Журнал — без текста (`:229`).

## Что учесть при нарезке

- **Факты** — [notes/fit-agent-turn.md](notes/fit-agent-turn.md), замер по transcript-ам этого Project-а 2026-12-04.
  Итог spike-а `worfy-agent-activity/01` (#2607): шаги background Subagent-ов приходят в поток Session и после конца
  хода Claude Code; шаги Subagent-а Codex — notification-ы app-server-а с `threadId`.
- **Граница хода — правило worfy:** ход начинает сообщение человека, как у Continuity
  (`src/main/agent/continuity.ts:78-80`). Поля Claude Code `turnOrigin`, `turnPosition` и `promptId` — внутренний
  формат без документации, только сверка. Test-ы — и на fixture-ах без этих полей.
- **Parallel, Ticket 1** (возражение 2): только по пересечению интервалов «вызов → результат». Общий `messageId` значит
  «один ответ», а не «одновременно». В fixtures — пара вызовов одного ответа один за другим, как в transcript-е
  `3e4ee5e6`, строки 1551-1553. Fake agent даёт каждому вызову свой ответ (`src/main/agent/fake-query.ts:492`), для
  parallel-вызовов его script нужно поправить.
- **Ticket 3, окно строк** (возражение 3): измерение высот строк сейчас внутри компонента Transcript
  (`src/renderer/session/Transcript.tsx:864` на main). Transcript без видимых изменений, его test-ы зелёные.
- **Объём.** Ход от сообщения — медиана 8 своих вызовов, максимум 474. С шагами Subagent-ов — максимум 5638, это
  больше 11 000 событий при окне Session в 5000 (`src/renderer/session/store.ts:63`). Файлы Subagent-ов одного хода —
  до 72 MB. Чтение старого хода — в worker индекса (ADR-0116, пункт 7); сегодня Session view и Subagent view разбирают
  transcript в main (`src/main/ipc/claude-home.ts:328-345`).
- **Журнал, Ticket 2.** Пишет observer реестра Session-ов (`src/main/agent/session/registry.ts:96-99`), файл на
  Session по образцу `guard-log` (`src/main/agent/guard-log.ts:1-4`). Решений по permission в нём нет: они в
  transcript-е, поле `permissionDecision`, а ADR-0005 запрещает копировать записанное там
  (`docs/adr/0005-worfy-own-state-inventory.md:5`). Цена раздела — прирост `costUsd` (`src/main/agent/turn-cost.ts:16-18`).
- **Шапка Session view** — 44 px, `overflow: hidden` (`src/renderer/session/session.css:26-38`). Ширину переключателя
  проверяет Ticket 5.
- **Входы, Ticket 8.** `OpenedSession` сейчас без времени (`src/renderer/session/navigation.ts:20-28`), Run history
  открывает transcript с конца. Место хода в файле — делением пополам по времени, как
  `src/main/flight-recorder/wave-prompts.ts:5-7`.
- **Codex.** Старый ход — только по запросу человека, коротким `codex app-server`. Начало, конец и длительность хода
  Codex сейчас выбрасываются (`src/main/vendors/codex/history.ts:176-192`), их нужно вернуть.
- **Live Work track, Ticket-ы 9 и 10.** Сейчас вид читает данные при открытии и при смене периода
  (`docs/features/work-track.md:25-26`). Пересчёт — не чаще раза в 5 с, GitHub — раз в минуту, как у Run history
  (`docs/features/flight-recorder.md:230-236`). Month и Linked machine — без live.
- **Кадры, Ticket 11.** Сценарий `test:frames` сейчас Session view не открывает (`test/e2e/frame-budget.spec.ts:201-203`).
- **Вид.** Вариант A [прототипа](prototype-agent-turn.html), его выбрал владелец. Данные в прототипе выдуманы и
  помечены. Прототип выбросить после переноса.
