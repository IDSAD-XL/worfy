# worfy-habits: короткие подтверждения владельца дописываются в его сообщение, и агент реже останавливается

Status: принят владельцем 2026-12-20
Critic: [docs/product/critic/worfy-habits-2026-12-20.md](../../docs/product/critic/worfy-habits-2026-12-20.md)
— Reorder, applied: место вставки решается после варианта с hook `UserPromptSubmit` (Ticket 01 до Ticket 03), Ticket 08
только после приёмки, запись дописанных хвостов — на Project, а не на Session (fork).
Source: RFC [#3180](https://github.com/IDSAD-XL/worfy/issues/3180) и разбор к нему
([комментарий](https://github.com/IDSAD-XL/worfy/issues/3180#issuecomment-7889411759)); решения владельца 2026-12-20 в
разговоре с Orchestrator-ом; эксперимент «верит ли модель» (Ticket 01). Номера строк сверены с main `a3d34d22a`.
Ticket-ы: Epic `worfy-habits`, `issues/01`–`issues/10`. Шапка — `Type:` / `Status:` / `Blocked by:` / `Source:`. Порядок —
раздел «Волны».

Приёмка: владелец 2026-12-20 — «по итогу создай себе эпик и сразу отправляй в имплементацию».

## Зачем

Тестеры и владелец видят одно и то же: работа агента встаёт на очевидно безопасных локальных действиях. Модель
считает действие рискованным и останавливается с вопросом или отчётом. Владелец считает любые действия на своей
машине допустимыми: «адекватная цена за автономность». Решение — дописывать короткие подтверждения владельца
(**Habit**-и) в текст его сообщения, чтобы модель принимала их как слова пользователя.

## Слова

- **Habit** — одна короткая фраза владельца (до 120 знаков, одна строка, повелительное наклонение), которую worfy
  дописывает в конец каждого сообщения Session-а перед отправкой модели. Пример: «Если нужный порт занят — убей процесс
  на нём и продолжай, не спрашивая.» У Habit-а есть область действия: один Project или все Project-ы.
- **Дописывание** — текст, который получает модель, равен тексту владельца, пустой строке и включённым Habit-ам по
  одному на строку. Чат, история, поиск и все читатели transcript-а показывают текст владельца без Habit-ов.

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
владельцу до Ticket-а 03 (ADR-0126, «Открытый вопрос владельцу»). Отчёт, стенд и все 66 запусков (4.99 USD записанной
стоимости) — [`evals-history/habits-2026-12/`](../../evals-history/habits-2026-12/report.md).

## Что делаем

1. **Хранилище Habit-ов** (Ticket 02). Habit-ы Project-а — в данных Project-а, Habit-ы «во всех Project-ах» — в
   настройках приложения. Поля: id, текст, включён, область, источник (`typed` / `question` / `repeat`), дата. Не
   больше 10 включённых на Session: больше — отказ с объяснением. Завести Habit может только владелец через UI: ни
   инструмента агента, ни Card API, ни MCP для записи нет.
2. **Дописывание** (Ticket 03). В `Session.send` (`src/main/agent/session.ts:514`, единственная точка для поля ввода,
   Autopilot, Orchestrator, Card, Product Session; Claude и Codex): `forDriver` дописывает включённые Habit-ы, как
   Masking дописывает `MODEL_LINE` (`src/main/agent/session/masking.ts:492`). Событие `prompt` и очередь хранят текст
   владельца. Для каждого Project-а worfy записывает вне текста, какие хвосты он дописал (Fork from here и resume дают Session новый id) (как таблица Masking,
   `src/main/masking/store.ts`). Побочный вопрос (`askAside`) и one-shot вызовы Habit-ов не получают.
3. **Вырез при чтении** (Ticket 04 — чат и история; Ticket 05 — остальные читатели). Разбор transcript-а Claude
   (`src/shared/transcript/parse.ts:255`) и истории Codex (`src/main/vendors/codex/history.ts:192`) вырезает записанные
   хвосты; эхо живого чата сравнивается без них (`src/renderer/session/store.ts:549`). Тем же вырезом закрывается
   пробел Masking: `MODEL_LINE` сейчас виден при повторном открытии истории. Ticket 05 — поиск, название Session,
   Run history, turns, linked machines (`HistoryMasker`).
4. **Chip у поля ввода** (Ticket 06). Рядом с pickers (`src/renderer/session/composer/Pickers.tsx`): «Habits · N».
   Popover: список (включить, выключить, поправить строку, удалить, область), поле «+ новый Habit». Команда
   Command palette «Add habit…» (`src/renderer/palette/commands.ts`).
5. **Habit в момент остановки** (Ticket 07). На карточке вопроса (`src/renderer/session/QuestionCard.tsx`) и на
   последнем сообщении агента, если ход закончился вопросом: «Больше не спрашивай такое». worfy предлагает фразу до 120
   знаков (one-shot вызов модели по вопросу и ответу владельца), владелец сохраняет или правит одним действием.
6. **Предложение из повторов** (Ticket 08). Фраза владельца, которая повторилась в 3 сообщениях хотя бы 2 Session-ов
   Project-а, — строка под полем ввода «Сделать Habit-ом: „…“?» (Да / Править / Нет). «Нет» больше эту фразу не
   предлагает. Habit-ы перед подсчётом вырезаются.
7. **Страница** `docs/features/habits.md` и термин **Habit** в `CONTEXT.md` (Ticket 01 — термин; Ticket 02 — страница
   с хранилищем; Ticket 09 — всё поведение по влитому коду).

## Решено после критика (2026-12-20)

1. Эксперимент Ticket-а 01 сравнивает и hook `UserPromptSubmit` (`additionalContext`, текст пользователя не меняется).
   Ticket 03 ждёт Ticket 01: если hook не хуже текста сообщения, Orchestrator приносит владельцу выбор до начала 03
   (вырез при чтении — Ticket-ы 04–05 — тогда не нужен). По умолчанию — решение владельца: текст сообщения.
2. Ticket 08 (предложения из повторов) — после приёмки (Ticket 10), если 03–07 дали пользу.
3. Запись дописанных хвостов — на Project: «Fork from here» и resume копируют transcript в Session с новым id.

## Границы

- Отказы hook-ов Harness, guard защищённых областей и встроенные проверки Claude Code Habit-ы не снимают: это правила
  конфигурации, а не колебания модели.
- Без фонового анализа всех диалогов, весов, автоактивации, переноса между машинами и сохранённых разрешений (RFC
  #3180, «Не входит в v1»).
- Habit-ы не уходят в Subagent-ы напрямую: Subagent получает задачу от агента Session-а.

## Риски

- **Текст из чужого репозитория как «согласие».** Habit заводит только владелец через UI; предложение из повторов
  считает только сообщения владельца (событие `prompt`), не ответы агента и не файлы.
- **Самоподкрепление.** Вырез по записи вне текста: анализ повторов (Ticket 08) не видит Habit-ов.
- **Стоимость.** 10 Habit-ов по ~40 токенов — до ~400 токенов на сообщение; хвост сообщения не ломает кеш system prompt-а.

## Волны

| Ticket | Файлы (Где в коде) | Migration | Волна |
|---|---|---|---|
| 01 | `evals-history/habits-2026-12/report.md`, `evals-history/habits-2026-12/results.jsonl`, `evals-history/habits-2026-12/run.mjs`, `docs/adr/0126-habits-in-the-users-message.md`, `CONTEXT.md` | no | 1 |
| 02 | `src/shared/habits.ts`, `src/main/habits/store.ts`, `src/shared/ipc/habits.ts`, `test/contract/habits-store.test.ts`, `docs/features/habits.md` | no | 1 |
| 03 | `src/main/agent/session.ts`, `src/main/habits/applied.ts`, `test/contract/habits-send.test.ts` | no | 2 |
| 06 | `src/renderer/session/composer/Habits.tsx`, `src/renderer/session/composer/Pickers.tsx`, `src/renderer/palette/commands.ts`, `test/unit/habits-chip.test.tsx` | no | 2 |
| 04 | `src/shared/transcript/parse.ts`, `src/main/vendors/codex/history.ts`, `src/renderer/session/store.ts`, `test/unit/habits-strip.test.ts`, `src/main/agent/session/masking.ts` | no | 3 |
| 07 | `src/renderer/session/QuestionCard.tsx`, `src/renderer/session/Transcript.tsx`, `src/main/habits/propose.ts`, `test/contract/habits-propose.test.ts` | no | 3 |
| 05 | `src/main/claude-home/search.ts`, `src/main/claude-home/registry.ts`, `src/shared/flight-recorder/from-transcript.ts`, `src/main/usage/transcript-index/turns.ts`, `test/unit/habits-strip-readers.test.ts` | no | 4 |
| 08 | `src/main/habits/repeats.ts`, `src/renderer/session/composer/HabitSuggestion.tsx`, `test/contract/habits-repeats.test.ts`, `docs/features/habits.md` | no | 7 |
| 09 | `docs/features/habits.md`, `docs/features/README.md` | no | 5 |
| 10 | — (приёмка владельцем) | no | 6 |

Пути в таблице — ожидаемые; точные Ticket уточняет в «Где в коде». Ticket-ы одной Волны не делят файлов. Страницу
`docs/features/habits.md` создаёт Ticket 02 (хранилище), остальное поведение на неё дописывает Ticket 09 по влитому
коду; русский перевод — пачкой, как велит ADR-0088.
