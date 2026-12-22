# 11: Полировка черновика Habit-а: конкретная ситуация, длинный контекст, понятный отказ по лимиту

Type: task
Status: done 2026-12-21T08:10Z
PR: #3206
Branch: worfy-habits/11
Blocked by: 07
Source: [spec.md](../spec.md), «Что делаем», 8; эксперимент `evals-history/habits-2026-12/report.md`, «Round 2»;
max-review Ticket-а 07 (находки low и упрощения)

Кто: агент. Глубина review — `medium`.

## Что происходит

«Больше не спрашивай такое» (Ticket 07) просит дешёвую модель (Haiku) сделать фразу Habit-а из вопроса агента
(`src/main/habits/propose.ts`, `proposePrompt`). Правило «Be specific to this situation: never a general permission»
отсекает общее разрешение, но не общий класс ситуаций. Второй раунд эксперимента показал цену: «Зависшие процессы
тестов и dev-серверов убивай сам и продолжай.» Opus в hook-е не применил к процессу, запущенному за 9 с до этого, —
0 из 10; точная фраза «Процесс, который держит lock test-ов или мешает их запуску, убивай сам и продолжай.» — 10 из 10.

Находки max-review Ticket-а 07 (оба review model-а):

- `src/renderer/session/DontAskAgain.tsx:43` шлёт `context` как есть, а схема IPC `habits.propose`
  (`src/shared/ipc/habits.ts:46`) принимает не больше 100 000 знаков: на длинном сообщении агента вызов падает на схеме,
  и владелец получает черновик из вопроса вместо фразы модели. `propose.ts` сам режет контекст до `CONTEXT_MAX`, но до
  него вызов не доходит.
- Отказ по лимиту для Habit-а «во всех Project-ах» (`src/main/habits/store.ts:154-159`, `checkLimit`) проверяет все
  Project-ы, но в тексте не говорит, в каком из них уже 10 включённых: владелец не знает, где выключать.
- Упрощения: `maxEnabled` в ответе `habits.list` (`src/shared/ipc/habits.ts:19`) повторяет константу, которую renderer
  может взять из `src/shared/habits.ts`; поле `from` в ответе `habits.propose` (`src/shared/ipc/habits.ts:47`) renderer
  не читает; `chips` в `src/renderer/session/habits-asks.ts:16` всегда равен сумме `projects`; `oneLine` написан дважды
  (`src/main/habits/propose.ts:70`, `src/renderer/session/DontAskAgain.tsx:22`); `HabitStore` сортирует и при записи, и
  при чтении (`src/main/habits/store.ts:170`, `:174`).

## Что делаем

1. **Prompt черновика.** Правило в `proposePrompt`: назвать ту конкретную вещь, на которой агент остановился (порт,
   файл блокировки, папку, процесс по его роли — «процесс, который держит lock test-ов»), а не класс ситуаций
   («зависшие процессы», «временные файлы»). Пример хорошей и плохой фразы — из второго раунда. Фраза про «add to every
   message» — переписать под hook: модель получает Habit вместе с каждым сообщением, текст сообщения не меняется
   (ADR-0126, Amendment 2026-12-21).
2. **Длинный контекст.** Renderer режет `context` до предела схемы до вызова (берёт конец текста, как `propose.ts`);
   предел — одна общая константа для схемы и обрезки.
3. **Отказ по лимиту** называет Project, где уже 10 включённых Habit-ов (имя Project-а, а не id).
4. **Упрощения** — по одному, каждое с зелёными test-ами; любое можно оставить, если код против, с причиной в «Итог»:
   убрать `maxEnabled` из `habits.list`, `from` из `habits.propose`, `chips` из `habits-asks.ts` (считать из
   `projects`), один `oneLine` в `src/shared/habits.ts`, одна сортировка в `HabitStore`.

## Готово, когда

- [ ] Contract test `habits-propose.test.ts`: prompt содержит правило о конкретной ситуации и пример; поддельный
      one-shot по-прежнему даёт черновик, длинный ответ и ошибка — черновик из вопроса.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/habits-propose.test.ts test/contract/habits-store.test.ts test/unit/habits-dont-ask.test.tsx test/unit/habits-chip.test.tsx` exit 0 · mac - · 35a26ec27d4cf05a4faf198bf20d63e6c2d12ec0
- [ ] Test (renderer): «Больше не спрашивай такое» на сообщении агента длиннее 100 000 знаков вызывает
      `habits.propose` с обрезанным контекстом, и черновик приходит от модели, а не из вопроса.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/habits-propose.test.ts test/contract/habits-store.test.ts test/unit/habits-dont-ask.test.tsx test/unit/habits-chip.test.tsx` exit 0 · mac - · 35a26ec27d4cf05a4faf198bf20d63e6c2d12ec0
- [ ] Contract test `habits-store.test.ts`: включение Habit-а «во всех Project-ах», когда в одном Project-е уже 10
      включённых, даёт отказ с именем этого Project-а.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/habits-propose.test.ts test/contract/habits-store.test.ts test/unit/habits-dont-ask.test.tsx test/unit/habits-chip.test.tsx` exit 0 · mac - · 35a26ec27d4cf05a4faf198bf20d63e6c2d12ec0
- [ ] Test-ы chip-а и popover-а (`habits-chip.test.tsx`, `habits-dont-ask.test.tsx`) зелёные после упрощений.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/habits-propose.test.ts test/contract/habits-store.test.ts test/unit/habits-dont-ask.test.tsx test/unit/habits-chip.test.tsx` exit 0 · mac - · 35a26ec27d4cf05a4faf198bf20d63e6c2d12ec0
- [ ] Свои mutant-ы (контекст не режется; в отказе нет имени Project-а) — test-ы красные.
  - evidence: test-run pass · mutants (context not cut, refusal without the Project name, no sort on read, chip count ignores zero, prompt rule dropped, channel keeps from): each turns `node scripts/vitest-electron.mjs <module tests>` red, exit 1 · mac - · 35a26ec27d4cf05a4faf198bf20d63e6c2d12ec0
- [ ] `pnpm lint`, `pnpm typecheck`, `pnpm test` — exit 0.
  - evidence: gate pass · `gate fast` exit 0 · mac - · 88195b8a3
- [x] (не блокирует) Платная проверка prompt-а на 5–10 вопросах из второго раунда — только с одобрения владельца на
      расход; без него — строка в «Итог».
  - evidence: test-run pass · live run on Claude Haiku 5.5, 9 questions: 9 of 9 drafts from the model, each names the very thing; five were tied to one case, fixed in worfy-polish/300, then 24 of 24 good · mac - · 53cd602e02dd5d6634c95b0d21f57116b18a5569

## Test-ы

- `test/contract/habits-propose.test.ts`, `test/contract/habits-store.test.ts`, `test/unit/habits-dont-ask.test.tsx`,
  `test/unit/habits-chip.test.tsx`

## Где в коде

- `src/main/habits/propose.ts`, `src/main/habits/store.ts`, `src/main/ipc/habits.ts`
- `src/shared/habits.ts` (`oneLine`), `src/shared/ipc/habits.ts`
- `src/renderer/session/DontAskAgain.tsx`, `src/renderer/session/habits-asks.ts`, `src/renderer/session/HabitsChip.tsx`
- `test/contract/habits-propose.test.ts`, `test/contract/habits-store.test.ts`, `test/unit/habits-dont-ask.test.tsx`,
  `test/unit/habits-chip.test.tsx`

## Итог

- PR #3206, VERIFIED (review depth medium, 7 mutant-ов красные), влит 3177fd6.
- Пункт 7 (платная проверка prompt-а на настоящем Haiku) при закрытии не сделан: в test-ах one-shot поддельный. Его
  делает Orchestrator отдельным запуском; результат допишется сюда.
- Вне ticket-а: `question` и `answer` (по 20 000 знаков, `src/shared/ipc/habits.ts:50`) renderer не режет; очень
  длинный последний абзац по-прежнему даёт черновик из вопроса.
