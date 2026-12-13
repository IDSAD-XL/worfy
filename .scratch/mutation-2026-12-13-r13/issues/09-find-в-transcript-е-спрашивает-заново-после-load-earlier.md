# 09 — find в transcript-е спрашивает main заново, когда «Load earlier» открыл пропущенные совпадения

Type: task
Status: done 2026-12-13T13:03Z
PR: #3086
Blocked by: —
Source: [spec.md](../spec.md), раздел «Выжившие — MED», находка S22-M9

Кто: агент. Глубина review — `low`.

## Что происходит

На коммите `cbfce7c84` find bar Session view (⌘F) считает совпадения в строках на экране сам, а часть файла transcript-а
до этих строк (до байта `earlier`) ищет main (`claudeHome.transcriptFind`). Main отдаёт последние совпадения
(`hits`) и число более старых, которые не вошли в ответ (`skipped`). `src/renderer/session/transcript-find.ts:343`–`:348`
решает, спрашивать ли снова: с начала (`from = 0`), если ответ устарел или если часть до строк стала меньше, чем
была в ответе (`before`), а ответ что-то пропустил:
`if (!fresh || (answer.skipped > 0 && earlier < answer.before)) from = 0` (`:346`).

Выживший mutant S22-M9: `|| (answer.skipped > 0 && earlier < answer.before)` удалено. После «Load earlier» в длинном
transcript-е строки, где были пропущенные совпадения, уже на экране, а нового запроса нет: старый ответ продолжает
считать их в `skipped`. Совпадения считаются дважды, и шаг по ним попадает не на ту строку. Test-ы
`test/unit/session-find.test.tsx` дают ответы с `skipped: 0`.

## Что делаем

Добавить test в `test/unit/session-find.test.tsx`, блок «the matches before the rows» (`:419`). Образец компонента с
кнопкой, которая меняет `earlier`, — test «asks main only for the part the window gave up» (`:486`). Проверка — через
то, что человек делает и видит: ⌘F, набор запроса (`press`, `type`, `:88`, `:98`), клик, счётчик
(`session-find-count`, `count`, `:97`); запросы к main — через `requests` и `reply` файла.

1. Компонент: строки `View` (`:77`) с `source.earlier` 600 и кнопка, которая добавляет строки спереди и ставит
   `earlier` 400 (как «Load earlier»).
2. `reply`: на первый запрос (`before: 600`) — `{ found: true, hits: [{ offset: 500, count: 1 }], total: 0, skipped: 3 }`,
   на второй — ответ без `skipped`.
3. ⌘F, набрать запрос, подождать debounce; клик по кнопке; подождать debounce →
   `requests.map(({ from, before }) => [from, before])` — `[[undefined, 600], [undefined, 400]]`; счётчик показывает
   число по второму ответу и строкам на экране.

С mutant-ом второго запроса нет.

Если test покажет, что код и сейчас неверен, код исправляется в том же PR, и это записывается в «Итог».

## Готово, когда

- [ ] Новый test в `test/unit/session-find.test.tsx`: с mutant-ом «`|| (answer.skipped > 0 && earlier < answer.before)` удалено»
      (`src/renderer/session/transcript-find.ts:346`) красный, без mutant-а — зелёный. Исполнитель ставит mutant в
      своём worktree, запускает test (`node scripts/vitest-electron.mjs test/unit/session-find.test.tsx`), снимает
      mutant (`git checkout -- src/renderer/session/transcript-find.ts`) и записывает оба exit code как evidence.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/session-find.test.tsx` exit 1 with mutant S22-M9 (`|| (answer.skipped > 0 && earlier < answer.before)` removed), exit 0 without it · mac - · 4d707b0ae8f77a4210a8734085d225875cdd8674
- [ ] Ни один существующий test не изменён; остальные test-ы файла зелёные.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/session-find.test.tsx` exit 0 (34 passed, existing tests unchanged) · mac - · 4d707b0ae8f77a4210a8734085d225875cdd8674
- [ ] `pnpm lint`, `pnpm typecheck` — exit 0; `ci-ok` зелёный на head PR.

## Тесты

- `test/unit/session-find.test.tsx` — критерий 1 (extend: блок «the matches before the rows», `:419`; образец — `:486`)

## Где в коде

- `src/renderer/session/transcript-find.ts` — решение о запросе (`:344`–`:348`, условие на `:346`), запрос `claudeHome.transcriptFind` (`:356`–`:357`).
- `test/unit/session-find.test.tsx` — `View` (`:77`), `press` (`:88`), `count` (`:97`), `type` (`:98`), блок «the matches before the rows» (`:419`), образец (`:486`).

## Итог

- Код верен: новый test зелёный на текущем `transcript-find.ts`, правки кода нет.
- Новый test в `test/unit/session-find.test.tsx:517`, блок «the matches before the rows»: строки с `earlier` 600, первый ответ main —
  `hits: [{ offset: 500, count: 1 }]`, `skipped: 3` (счётчик `5 of 5`); кнопка `load earlier` добавляет две строки спереди и ставит
  `earlier` 400. Ждём второй запрос с начала (`[undefined, 400]`) и счётчик `5 of 5`: четыре совпадения в строках и одно, которое
  main ещё держит до строки 400, — а не 7, если бы три пропущенных считались ещё раз.
- Mutant S22-M9 (`transcript-find.ts:346`, удалено `|| (answer.skipped > 0 && earlier < answer.before)`): красный только новый test,
  exit 1 (второго запроса нет); без mutant-а — 34 из 34, exit 0.
- Ещё два mutant-а той же строки: `earlier > answer.before` и `answer.skipped > 3` — оба красные (новый test), exit 1.
- Существующие test-ы не тронуты. `pnpm typecheck`, `pnpm lint` — exit 0.
