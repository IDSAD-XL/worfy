# 02: Хранилище Habit-ов: Project и все Project-ы, только из UI владельца

Type: task
Status: claimed 2026-12-20T15:48Z
Branch: worfy-habits/02
Blocked by: —
Source: [spec.md](../spec.md), «Что делаем», 1

Кто: агент. Глубина review — `medium`.

## Что происходит

Habit-ов нет. Настройки Project-а — `src/main/projects/settings.ts` (файл в данных Project-а), настройки приложения —
`src/main/settings/store.ts` (`app-settings.json`). Схемы IPC — `src/shared/ipc/*.ts` (zod).

## Что делаем

1. `src/shared/habits.ts`: тип `Habit` (`id`, `text`, `enabled`, `scope: 'project' | 'all'`, `source: 'typed' |
   'question' | 'repeat'`, `createdAt`), проверка текста — одна строка, без управляющих знаков, 3–120 знаков после
   trim; лимит `MAX_ENABLED = 10` на Session (Project + «все»).
2. `src/main/habits/store.ts`: чтение и запись Habit-ов Project-а (рядом с его настройками) и общих (в настройках
   приложения или своём файле в данных приложения); атомарная запись; повреждённый файл — пустой список и строка в
   log, не падение. Функция `enabledFor(projectId): string[]` — тексты для дописывания, по порядку создания, сначала
   общие.
3. IPC `src/shared/ipc/habits.ts` + обработчик в main: list, add, update (текст, включён, область), remove. Канала
   для агента, Card API или MCP нет.
4. Страница `docs/features/habits.md`: что такое Habit, где хранится, лимиты (поведение UI дописывает Ticket 09).

## Готово, когда

- [ ] Contract test `habits-store.test.ts`: add/update/remove/list для Project-а и «всех»; `enabledFor` — сначала
      общие, выключенные не попадают; 11-й включённый — отказ с текстом причины.
  - evidence: test-run pass · `pnpm test test/contract/habits-store.test.ts` exit 0 · mac - · 2e9bae09c34cf85a2da500e3e8f7c2c47235c860
- [ ] Test: текст с переводом строки, пустой, длиннее 120 — отказ; повреждённый файл — пустой список, без исключения.
  - evidence: test-run pass · `pnpm test test/contract/habits-store.test.ts` exit 0 · mac - · 2e9bae09c34cf85a2da500e3e8f7c2c47235c860
- [ ] Test: в preload/IPC нет пути записи Habit-а, кроме обработчиков этого Ticket-а (grep-test по каналам).
  - evidence: test-run pass · `pnpm test test/contract/habits-store.test.ts` exit 0 · mac - · 2e9bae09c34cf85a2da500e3e8f7c2c47235c860
- [ ] `pnpm lint`, `pnpm typecheck`, `pnpm test` — exit 0.
  - evidence: gate pass · `gate fast` exit 0 · mac - · 2e9bae09c34cf85a2da500e3e8f7c2c47235c860

## Test-ы

- `test/contract/habits-store.test.ts` (new)

## Где в коде

- `src/shared/habits.ts`, `src/main/habits/store.ts`, `src/shared/ipc/habits.ts`
- `src/main/ipc/` (регистрация обработчика), `docs/features/habits.md`
