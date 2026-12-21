# 254 — Habits: вопрос в коде и устаревшее число chip-а

Type: task
Status: done 2026-12-21T03:41Z
PR: #3192
Branch: worfy-polish/254
Blocked by: —
Source: review of worfy-habits 06 (#3187) and 07 (#3189), owner decision 2026-12-21

Кто: агент. Глубина review — `medium`.

## Что происходит

1. **Вопрос в коде.** `src/renderer/session/asking.ts` (`trailingQuestion`, `CLOSERS`) считает вопросом последний абзац
   сообщения агента, если он кончается на «?». Абзацы режутся по пустым строкам, а разметку Markdown функция не читает.
   Поэтому вопросом считается:
   - сообщение, которое кончается fenced code block-ом с последней строкой на `?` («Here is the query:» и блок ```sql
     с `WHERE id = ?`): «Don't ask this again» появляется, а draft Habit-а делается из кода;
   - сообщение, которое кончается цитатой (`> Why does it crash?`);
   - сообщение, которое кончается ссылкой, у которой URL кончается на `?` (`[the page](https://example.com/search?)`):
   `)` входит в `CLOSERS`, и `?` внутри URL читается как конец фразы.
2. **Устаревшее число chip-а.** Chip «Habits · N» (`src/renderer/session/HabitsChip.tsx`) читает список при монтировании,
   при открытии popover-а и после своей записи. Запись в другом месте его не обновляет: в другом chip-е того же Project
   (вторая Session), через «Don't ask this again», или Habit всех Project-ов, изменённый в chip-е Session другого Project-а.
   Число остаётся прежним до следующего открытия popover-а.

## Что делаем

1. Вопрос — только последний абзац прозы. `asking.ts` читает сообщение блоками: fenced code block (``` или ~~~, до
   закрывающего fence или до конца текста), цитата (строки с `>` и их ленивое продолжение), абзац прозы. Fenced block и
   цитата в конце сообщения пропускаются; вопросом считается последний абзац прозы перед ними, если он кончается на «?».
   `?` внутри URL ссылки (`[text](url)`, `<url>`) не считается; голый URL с `?` в конце — как в GFM: `?` в конце не
   часть URL. `beforeQuestion` отдаёт блоки до абзаца вопроса.
2. Событие `habits.changed` (`eventChannel`, `local`) с `{ projectId, scope }`: main шлёт его во все окна после каждой
   записи store-а (`habits.add`, `habits.update`, `habits.remove`). Смена scope трогает файл всех Project-ов, поэтому
   приходит со `scope: 'all'`. Событие только сообщает: писать по нему нечем. Каждый смонтированный chip перечитывает
   список, когда `scope` — `all` или `projectId` — его Project.
3. `test/contract/habits-store.test.ts` закрепляет: каналы домена — пять invoke и одно событие, все `local`; handler-а у
   события нет; других каналов с Habit в имени нет; запись store-а по-прежнему только из IPC handler-ов.
4. Composer bar не меняется: ничего нового на нём (windows-e2e проверяет раскладку:
   `test/e2e/session-controls.spec.ts:388`, `context-meter.spec.ts:131`, `product-session.spec.ts:565`).
5. `docs/features/habits.md`.

## Готово, когда

- [ ] Test: сообщение, которое кончается fenced block-ом с `?` в последней строке, — не вопрос; абзац прозы с «?» перед
  блоком — вопрос, без кода.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/habits-dont-ask.test.tsx` exit 0 · mac - · 03f1a1fbb52b4149b47e70cd14afdde9d09bf945
- [ ] Test: сообщение, которое кончается цитатой `> Why does it crash?`, — не вопрос.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/habits-dont-ask.test.tsx` exit 0 · mac - · 03f1a1fbb52b4149b47e70cd14afdde9d09bf945
- [ ] Test: сообщение, которое кончается ссылкой с `?` в конце URL, — не вопрос.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/habits-dont-ask.test.tsx` exit 0 · mac - · 03f1a1fbb52b4149b47e70cd14afdde9d09bf945
- [ ] Test: обычный вопрос в последнем абзаце — по-прежнему вопрос.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/habits-dont-ask.test.tsx` exit 0 · mac - · 03f1a1fbb52b4149b47e70cd14afdde9d09bf945
- [ ] Test: chip перечитывает список по `habits.changed` своего Project-а и по `scope: 'all'` любого Project-а; событие
  другого Project-а со `scope: 'project'` его не трогает.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/habits-chip.test.tsx` exit 0 · mac - · 03f1a1fbb52b4149b47e70cd14afdde9d09bf945
- [ ] Contract test: handler-ы шлют `habits.changed` после add, update и remove с верным scope; канал `local`, handler-а
  нет; запись Habit-а — по-прежнему только из окна владельца.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/habits-store.test.ts test/contract/habits-propose.test.ts` exit 0 · mac - · 03f1a1fbb52b4149b47e70cd14afdde9d09bf945
- [ ] Mutant: без пропуска fenced block-а — test красный; chip не слушает событие — test красный.
  - evidence: test-run pass · 2 mutants (fenced block not skipped in asking.ts; chip ignores habits.changed): each red in `node scripts/vitest-electron.mjs test/unit/habits-dont-ask.test.tsx test/unit/habits-chip.test.tsx` exit 1 · mac - · 03f1a1fbb52b4149b47e70cd14afdde9d09bf945
- [ ] `docs/features/habits.md` описывает правило вопроса и событие.
  - evidence: commit pass · worfy-polish/254: Habits — a question only in prose, and the chip follows writes made elsewhere · - - · 03f1a1fbb52b4149b47e70cd14afdde9d09bf945
- [ ] `pnpm lint`, `pnpm typecheck`, `pnpm test` — exit 0; `node scripts/check-personal.mjs` — exit 0.
- [ ] `ci-ok` зелёный на head PR.

## Test-ы

- `test/unit/habits-dont-ask.test.tsx` — какое сообщение спрашивает.
- `test/unit/habits-chip.test.tsx` — chip по событию.
- `test/contract/habits-store.test.ts` — событие после записи, каналы домена.
- `test/contract/habits-propose.test.ts` — новый dep handler-ов.

## Где в коде

- `src/renderer/session/asking.ts` — блоки сообщения, вопрос только в прозе
- `src/shared/ipc/habits.ts` — канал `habits.changed`
- `src/main/ipc/habits.ts` — событие после каждой записи
- `src/main/habits/store.ts` — `removeHabit` отдаёт удалённый Habit (его scope для события)
- `src/renderer/session/HabitsChip.tsx` — подписка на событие
- `docs/features/habits.md` — правило вопроса, событие
- `test/unit/habits-dont-ask.test.tsx`, `test/unit/habits-chip.test.tsx`, `test/contract/habits-store.test.ts`,
  `test/contract/habits-propose.test.ts`

## Итог

Заполняется при закрытии.
