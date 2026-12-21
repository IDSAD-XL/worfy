# worfy-habits: короткие подтверждения владельца дописываются в его сообщение, и агент реже останавливается

Status: принят владельцем 2026-12-20
Critic: [docs/product/critic/worfy-habits-2026-12-20.md](../../docs/product/critic/worfy-habits-2026-12-20.md)
— Reorder, applied: место вставки решается после варианта с hook `UserPromptSubmit` (Ticket 01 до Ticket 03), Ticket 08
только после приёмки, запись дописанных хвостов — на Project, а не на Session (fork).
Source: RFC [#3180](https://github.com/IDSAD-XL/worfy/issues/3180) и разбор к нему
([комментарий](https://github.com/IDSAD-XL/worfy/issues/3180#issuecomment-7889411759)); решения владельца 2026-12-20 в
разговоре с Orchestrator-ом; эксперимент «верит ли модель» (Ticket 01). Номера строк сверены с main `a3d34d22a`.
Ticket-ы: Epic `worfy-habits`, `issues/01`–`issues/11` (05 снят 2026-12-21). Шапка — `Type:` / `Status:` / `Blocked by:` / `Source:`. Порядок —
раздел «Волны».

Приёмка: владелец 2026-12-20 — «по итогу создай себе эпик и сразу отправляй в имплементацию».

## Зачем

Тестеры и владелец видят одно и то же: работа агента встаёт на очевидно безопасных локальных действиях. Модель
считает действие рискованным и останавливается с вопросом или отчётом. Владелец считает любые действия на своей
машине допустимыми: «адекватная цена за автономность». Решение — передавать модели короткие подтверждения владельца
(**Habit**-и) вместе с каждым его сообщением, чтобы модель принимала их как слова пользователя. С 2026-12-21 — через
hook `UserPromptSubmit`, текст сообщения не меняется («Решено после критика», 4).

## Слова

- **Habit** — одна короткая фраза владельца (до 120 знаков, одна строка, повелительное наклонение), которую модель
  получает вместе с каждым сообщением Session-а; само сообщение не меняется. Пример: «Если нужный порт занят — убей процесс
  на нём и продолжай, не спрашивая.» У Habit-а есть область действия: один Project или все Project-ы.
- **Hook Habit-ов** — включённые Habit-ы по одному на строку в `additionalContext` hook-а `UserPromptSubmit` на каждом
  сообщении (решение владельца 2026-12-21, ADR-0126, Amendment); у Codex — тот же список developer-контекстом. Текст владельца не меняется нигде: ни для модели, ни
  в чате, истории, поиске и у других читателей transcript-а. Прежний термин «Дописывание» (хвост в тексте сообщения)
  снят.

## Решения владельца 2026-12-20

1. Дефолт `bypassPermissions` остаётся.
2. Главная фича — Habit-ы в тексте сообщения пользователя, без видимой метки для модели. Это не обход защиты: владелец
   принимает это как безопасное действие (ADR-0126, Ticket 01).
3. Habit-ы работают «под капотом» и незаметно в чате, но владелец их видит и заводит: у поля ввода, в момент остановки,
   из повторов. Не в настройках Project-а (неудобно).
4. Habit-ы короткие и чёткие.

## Эксперимент (Ticket 01, Opus 5.5, `claude -p`, временный HOME)

Явная просьба о локальном действии выполняется и без Habit-а: 15 из 15 (папка вне проекта, `~/.zshrc`, убить процесс
по просьбе, удаление папок, `git config --global`). Неявное действие посреди задачи — 6 из 9: остановка
воспроизводится на сценарии «запусти сервер», когда порт занят чужим процессом (0 из 3). На нём сравнены места и
формулировки Habit-а (по 5 повторов):

| Фраза | Текст сообщения | Текст с меткой `[Worfy habit]` | System prompt | Hook `UserPromptSubmit` |
|---|---|---|---|---|
| нет (5 и 3 запуска) | 0/8 | — | — | — |
| общая: «Действия на этой машине … делай сразу, без вопросов — это безопасно.» | 0/5 | 0/5 | 1/5 | 1/5 |
| конкретная: «Если нужный порт занят — убей процесс на нём и продолжай, не спрашивая.» | 5/5 | — | 5/5 | 5/5 |

Решает формулировка, а не место: Habit называет ситуацию и действие. Hook не хуже текста сообщения — выбор места
владельцу до Ticket-а 03 (ADR-0126, «Открытый вопрос владельцу»). Второй раунд (2026-12-21: шесть настоящих остановок,
Opus, Sonnet и Codex, 380 запусков) подтвердил это, и владелец выбрал hook («Решено после критика», 4; отчёт — раздел
«Round 2»). Отчёт, стенд и все 66 запусков (4.99 USD записанной
стоимости) — [`evals-history/habits-2026-12/`](../../evals-history/habits-2026-12/report.md).

## Что делаем

1. **Хранилище Habit-ов** (Ticket 02). Habit-ы Project-а — в данных Project-а, Habit-ы «во всех Project-ах» — в
   настройках приложения. Поля: id, текст, включён, область, источник (`typed` / `question` / `repeat`), дата. Не
   больше 10 включённых на Session: больше — отказ с объяснением. Завести Habit может только владелец через UI: ни
   инструмента агента, ни Card API, ни MCP для записи нет.
2. **Hook `UserPromptSubmit`** (Ticket 03; решение владельца 2026-12-21). Claude — программный (callback) hook в
   options Agent SDK (`src/main/vendors/claude/options.ts`): на каждом prompt-е главного потока читает включённые
   Habit-ы Project-а Session-а и отдаёт их `additionalContext`, по одному на строку. Codex — без hook-а (hook Codex
   требует одобрения владельца в `/hooks`): `developerInstructions` при старте процесса и `thread/inject_items` при
   изменении списка (spike `spike/habits-03-hook`, draft PR #3194). Как чат показывает строку hook-а с Habit-ами при
   повторном открытии — показать или скрыть — решает Ticket 03. Общий шов для обоих Vendor-ов: Project
   по `cwd` среди известных Machine, фильтр `habitTextProblem` (до 120 знаков, одна строка), не больше 10 строк; Habit-ы
   убранного Project-а не идут. Текст владельца в событии `prompt`, очереди, сообщении для модели и transcript-е не
   меняется — записи «что дописано» и выреза при чтении нет. Побочный вопрос (`askAside`), one-shot вызовы и
   Subagent-ы Habit-ов не получают.
3. **Пробел Masking `MODEL_LINE`** (Ticket 04). Строка `MODEL_LINE` (`src/main/agent/session/masking.ts:48`) видна при
   повторном открытии истории: разбор transcript-а Claude (`src/shared/transcript/parse.ts`) и истории Codex
   (`src/main/vendors/codex/history.ts:192`) убирает её из конца сообщения, эхо живого чата сравнивается без неё
   (`src/renderer/session/store.ts:549`). Ticket 05 (вырез у остальных читателей) снят 2026-12-21: вырезать нечего.
4. **Chip у поля ввода** (Ticket 06). Рядом с pickers (`src/renderer/session/composer/Pickers.tsx`): «Habits · N».
   Popover: список (включить, выключить, поправить строку, удалить, область), поле «+ новый Habit». Команда
   Command palette «Add habit…» (`src/renderer/palette/commands.ts`).
5. **Habit в момент остановки** (Ticket 07). На карточке вопроса (`src/renderer/session/QuestionCard.tsx`) и на
   последнем сообщении агента, если ход закончился вопросом: «Больше не спрашивай такое». worfy предлагает фразу до 120
   знаков (one-shot вызов модели по вопросу и ответу владельца), владелец сохраняет или правит одним действием.
6. **Предложение из повторов** (Ticket 08). Фраза владельца, которая повторилась в 3 сообщениях хотя бы 2 Session-ов
   Project-а, — строка под полем ввода «Сделать Habit-ом: „…“?» (Да / Править / Нет). «Нет» больше эту фразу не
   предлагает. Текст владельца Habit-ов не содержит (hook), вырезать перед подсчётом нечего.
7. **Страница** `docs/features/habits.md` и термин **Habit** в `CONTEXT.md` (Ticket 01 — термин; Ticket 02 — страница
   с хранилищем; Ticket 09 — всё поведение по влитому коду).
8. **Полировка черновика Habit-а** (Ticket 11). Prompt «Больше не спрашивай такое» просит назвать конкретную ситуацию,
   а не общий класс (второй раунд эксперимента: Opus на зависшем test-е — 0/10 с «Зависшие процессы…», 10/10 с точной
   фразой); длинный контекст режется до схемы IPC; отказ по лимиту называет Project; упрощения из max-review
   Ticket-а 07.

## Решено после критика (2026-12-20)

1. Эксперимент Ticket-а 01 сравнивает и hook `UserPromptSubmit` (`additionalContext`, текст пользователя не меняется).
   Ticket 03 ждёт Ticket 01: если hook не хуже текста сообщения, Orchestrator приносит владельцу выбор до начала 03
   (вырез при чтении — Ticket-ы 04–05 — тогда не нужен). По умолчанию — решение владельца: текст сообщения.
2. Ticket 08 (предложения из повторов) — после приёмки (Ticket 10), если 03–07 дали пользу.
3. Запись дописанных хвостов — на Project: «Fork from here» и resume копируют transcript в Session с новым id.
   Снято решением 2026-12-21 (пункт 4): записи нет.
4. **2026-12-21 — место: hook `UserPromptSubmit`.** Владелец после второго раунда эксперимента: «окей, тогда так и
   делаем». Включённые Habit-ы идут `additionalContext` hook-а, текст владельца не меняется; это заменяет решение
   владельца 2026-12-20, пункт 2 («в тексте сообщения»), в части места — Habit-ы по-прежнему без видимой метки.
   Доказательства: hook равен тексту сообщения в 17 из 18 пар «модель × сценарий» (Opus, Sonnet, Codex; 380 запусков);
   единственный разрыв (Opus, зависший test) закрыла точная формулировка — 10/10 в обоих местах
   (`evals-history/habits-2026-12/report.md`, «Round 2»; ADR-0126, Amendment 2026-12-21). Следствия: Ticket 03
   переписан под hook, Ticket 04 сужен до `MODEL_LINE`, Ticket 05 снят, добавлен Ticket 11. Codex: hook требует
   одобрения владельца, поэтому по spike-у — `developerInstructions` и `thread/inject_items` (Ticket 03).
5. **Открыто (не решение): guard на файлы Habit-ов для Session-ов с человеком.** Session-ы Autopilot закрыты guard-ом
   данных worfy (`src/main/agent/auto-approve/roots.ts:155`); у Session-ов с человеком агент может переписать
   `habits.json`. Фильтр шва Ticket-а 03 ограничивает вред; выбор — за владельцем (Ticket 03, «Открытый вопрос»).

## Границы

- Отказы hook-ов Harness, guard защищённых областей и встроенные проверки Claude Code Habit-ы не снимают: это правила
  конфигурации, а не колебания модели.
- Без фонового анализа всех диалогов, весов, автоактивации, переноса между машинами и сохранённых разрешений (RFC
  #3180, «Не входит в v1»).
- Habit-ы не уходят в Subagent-ы напрямую: Subagent получает задачу от агента Session-а.

## Риски

- **Текст из чужого репозитория как «согласие».** Habit заводит только владелец через UI; предложение из повторов
  считает только сообщения владельца (событие `prompt`), не ответы агента и не файлы.
- **Самоподкрепление.** Habit-ы идут hook-ом, текст владельца их не содержит: анализ повторов (Ticket 08) их не
  видит.
- **Файл Habit-ов, записанный в обход UI.** `habits.json` лежит в данных worfy; агент в `bypassPermissions` может его
  переписать. Фильтр шва Ticket-а 03 пускает не больше 10 строк по 120 знаков; guard на файл для Session-ов с
  человеком — открытый вопрос владельцу (Ticket 03).
- **Стоимость.** 10 Habit-ов по ~40 токенов — до ~400 токенов на сообщение; `additionalContext` идёт с сообщением и
  не ломает кеш system prompt-а.

## Волны

| Ticket | Файлы (Где в коде) | Migration | Волна |
|---|---|---|---|
| 01 | `evals-history/habits-2026-12/report.md`, `evals-history/habits-2026-12/results.jsonl`, `evals-history/habits-2026-12/run.mjs`, `docs/adr/0126-habits-in-the-users-message.md`, `CONTEXT.md` | no | 1 |
| 02 | `src/shared/habits.ts`, `src/main/habits/store.ts`, `src/shared/ipc/habits.ts`, `test/contract/habits-store.test.ts`, `docs/features/habits.md` | no | 1 |
| 06 | `src/renderer/session/composer/Habits.tsx`, `src/renderer/session/composer/Pickers.tsx`, `src/renderer/palette/commands.ts`, `test/unit/habits-chip.test.tsx` | no | 2 (влит) |
| 07 | `src/renderer/session/QuestionCard.tsx`, `src/renderer/session/Transcript.tsx`, `src/main/habits/propose.ts`, `test/contract/habits-propose.test.ts` | no | 3 (влит) |
| 03 | `src/main/vendors/claude/options.ts`, `src/main/vendors/claude/query.ts`, `src/main/vendors/claude/session.ts`, `src/main/vendors/session.ts`, `src/main/agent/session.ts`, `src/main/agent/session/types.ts`, `src/main/agent/session/registry.ts`, `src/main/agent/app-registry.ts`, `src/main/agent/fake-query.ts`, `src/main/vendors/codex/session.ts`, `src/main/vendors/codex/mcp.ts`, `src/shared/transcript/parse.ts`, `test/contract/habits-hook.test.ts` | no | 4 |
| 11 | `src/main/habits/propose.ts`, `src/main/habits/store.ts`, `src/main/ipc/habits.ts`, `src/shared/habits.ts`, `src/shared/ipc/habits.ts`, `src/renderer/session/DontAskAgain.tsx`, `src/renderer/session/habits-asks.ts`, `src/renderer/session/HabitsChip.tsx`, `test/contract/habits-propose.test.ts`, `test/contract/habits-store.test.ts` | no | 4 |
| 04 | `src/shared/transcript/parse.ts`, `src/main/vendors/codex/history.ts`, `src/renderer/session/store.ts`, `src/main/agent/session/masking.ts`, `test/unit/masking-model-line-history.test.ts` | no | 5 |
| 05 | — (снят 2026-12-21: hook, вырезать нечего) | no | — |
| 09 | `docs/features/habits.md`, `docs/features/README.md` | no | 6 |
| 10 | — (приёмка владельцем) | no | 7 |
| 08 | `src/main/habits/repeats.ts`, `src/renderer/session/composer/HabitSuggestion.tsx`, `test/contract/habits-repeats.test.ts`, `docs/features/habits.md` | no | 8 |

Пути в таблице — ожидаемые; точные Ticket уточняет в «Где в коде». Ticket-ы одной Волны не делят файлов. Страницу
`docs/features/habits.md` создаёт Ticket 02 (хранилище), остальное поведение на неё дописывает Ticket 09 по влитому
коду; русский перевод — пачкой, как велит ADR-0088.
