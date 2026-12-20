# 03: Дописывание включённых Habit-ов в сообщение для модели и запись вне текста

Type: task
Status: open
Blocked by: 01, 02
Source: [spec.md](../spec.md), «Что делаем», 2

Кто: агент. Глубина review — `high` (текст, который получает модель, у всех Session).

## Что происходит

`Session.send` (`src/main/agent/session.ts:514`) — единственная точка для поля ввода, Autopilot, Orchestrator, Card,
Product Session и Node-Session-ов; `deliver()` (`:1091`) шлёт событие `prompt` с текстом владельца и вызывает
`run.handle.send(this.forDriver(message))` (`:1097`); очередь — тот же `forDriver` (`:1302`). Masking дописывает
`MODEL_LINE` только для модели (`src/main/agent/session/masking.ts:492`, `:576`) и хранит таблицу Session-а в
`src/main/masking/store.ts`.

## Что делаем

1. В `forDriver` после Masking: если у Session-а есть Project и включённые Habit-ы (`enabledFor`), текст для модели =
   текст + `\n\n` + Habit-ы по одному на строку. Slash-команда остаётся первой. Пустое сообщение (только вложения) —
   Habit-ы тоже идут.
2. `src/main/habits/applied.ts`: для каждого Project-а (и для Session-ов без Project-а — не нужно: им Habit-ов нет) —
   множество дописанных хвостов (точный текст после `\n\n`), файл в данных приложения, режим 0600, не больше 200
   хвостов на Project (старые выпадают). Не на Session: Fork from here и resume дают Session новый id (критик, 3).
   Место вставки — по итогу Ticket-а 01 (spec, «Решено после критика», 1).
   Функция `strip(text, tails)` — общая, в `src/shared/habits.ts`: убирает один хвост из конца, если текст им
   заканчивается.
3. Событие `prompt`, очередь и `CarriedMasking` хранят текст владельца без Habit-ов.
4. Не получают Habit-ов: `askAside`, one-shot вызовы (`src/main/vendors/claude/one-shot.ts` и подобные),
   Subagent-ы.
5. Claude и Codex — одинаково (шов общий).

## Готово, когда

- [ ] Contract test `habits-send.test.ts`: с двумя включёнными Habit-ами драйвер (поддельный handle) получает текст +
      оба Habit-а; событие `prompt` — текст владельца; выключенный Habit не идёт; Session без Project-а — без Habit-ов.
- [ ] Test: запись хвоста в `applied` после отправки; `strip` возвращает текст владельца; slash-команда первой.
- [ ] Test: сообщение из очереди и из Autopilot (через `send`) получает Habit-ы; `askAside` — нет.
- [ ] Test: Codex handle получает тот же текст.
- [ ] Свои mutant-ы (Habit-ы в событие `prompt`; запись хвоста пропущена) — test-ы красные.
- [ ] `pnpm lint`, `pnpm typecheck`, `pnpm test` — exit 0.

## Test-ы

- `test/contract/habits-send.test.ts` (new)

## Где в коде

- `src/main/agent/session.ts`, `src/main/habits/applied.ts`, `src/shared/habits.ts` (функция `strip`)
- `test/contract/habits-send.test.ts`
