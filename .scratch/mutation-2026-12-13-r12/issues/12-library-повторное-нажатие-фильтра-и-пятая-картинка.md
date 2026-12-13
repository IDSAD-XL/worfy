# 12 — Library: повторное нажатие фильтра не роняет экран, пятая картинка ставится на следующем кадре

Type: task
Status: done 2026-12-13T13:03Z
PR: #3086
Blocked by: —
Source: [spec.md](../spec.md), раздел «Выжившие — MED», находки S23-M10 и S23-M11

Кто: агент. Глубина review — `low`.

## Что происходит

На коммите `171ecb27b` в Library (окно всех Results, `src/renderer/results/Library.tsx`) две проверки никто не
проверяет.

- Фильтр. Кнопки фильтра по виду (All, Cards, …) — `ToggleGroup` (`:438`); повторное нажатие нажатой кнопки отдаёт
  `null` (так устроен `ToggleGroup` кита). `choose` (`:387`) такой `null` пропускает (`if (next === null) return`,
  `:388`). Выживший mutant S23-M10: эта строка удалена. Фильтр становится `null`, `matchesFilter`
  (`src/shared/results/library.ts:53`) бросает на `KINDS_OF[null]` (`:54`), и Library перестаёт рисоваться — человек
  нажал уже нажатую кнопку и потерял окно. Test фильтра (`test/unit/library-view.test.tsx:432`) нажимает только
  ненажатые кнопки.
- Очередь картинок. Плитки у вида ставят `<img>` по очереди: кадр (`onFrame`, `:120`) ставит до `MOUNT_PER_FRAME` (4,
  `:69`) картинок и просит следующий кадр, если ждущих было больше (`pictures.length > MOUNT_PER_FRAME`, `:124`;
  `nextFrame`, `:116`). Выживший mutant S23-M11: `> MOUNT_PER_FRAME + 1`. Ровно при 5 ждущих картинках пятая не
  ставится до следующей прокрутки. Test очереди (`:700`) берёт 10 картинок, где граница 5 не встречается.

## Что делаем

Добавить test-ы в `test/unit/library-view.test.tsx`. Проверка — через то, что видит и нажимает человек: кнопки
фильтра по роли и имени, нажатость, плитки и `<img>` в них.

1. S23-M10, в блоке «Library: days, filter, search, origin» (`:394`), по образцу `:432`: `mountLibrary([...])`
   (`:388`) с Results разных видов; Library открыта на All (`pressed`, `:284`, — `['All']`); клик по «All»
   (`within(dialog).getByRole('button', { name: 'All' })`) → «All» по-прежнему нажата, плитки (`libraryTiles`, `:290`)
   те же. С mutant-ом рисование падает.
2. S23-M11, в блоке «Library: the tiles near the view take turns to mount» (`:683`), по образцу `:700`: 5 картинок
   (`screenshot`, `:48`), `layOut(5)` (`:691`) так, что все пять в виду, `openNearAll()` (`:245`), два `runFrame()`
   (`:208`) → `document.querySelectorAll('img')` — 5. С mutant-ом 4.

Пересечение: Ticket `worfy-polish/230` (blocked, Library в бюджете кадров на CI Mac) называет `Library.tsx` и этот
test-файл; его test-ы очереди уже на main (`:683`). Кто приземляется вторым, делает rebase.

Если test покажет, что код и сейчас неверен, код исправляется в том же PR, и это записывается в «Итог».

## Готово, когда

- [ ] Новый test в `test/unit/library-view.test.tsx`: с mutant-ом «`if (next === null) return` удалено»
      (`src/renderer/results/Library.tsx:388`) красный, без mutant-а — зелёный.
  - evidence: test-run pass · mutant S23-M10 applied: `node scripts/vitest-electron.mjs test/unit/library-view.test.tsx` exit 1; without it exit 0 · mac - · e6b97a542c399cffa689366496d5ce97f7960eed
- [ ] Новый test там же: с mutant-ом «`pictures.length > MOUNT_PER_FRAME` → `> MOUNT_PER_FRAME + 1`»
      (`src/renderer/results/Library.tsx:124`) красный, без mutant-а — зелёный.
  - evidence: test-run pass · mutant S23-M11 applied: `node scripts/vitest-electron.mjs test/unit/library-view.test.tsx` exit 1; without it exit 0 · mac - · e6b97a542c399cffa689366496d5ce97f7960eed
- [ ] Для каждого из двух mutant-ов исполнитель ставит его в своём worktree, запускает test
      (`node scripts/vitest-electron.mjs test/unit/library-view.test.tsx`), снимает mutant
      (`git checkout -- src/renderer/results/Library.tsx`) и записывает оба exit code как evidence.
  - evidence: test-run pass · each mutant applied then removed by `git checkout -- src/renderer/results/Library.tsx`; `node scripts/vitest-electron.mjs test/unit/library-view.test.tsx` exit 1 with each, exit 0 without · mac - · e6b97a542c399cffa689366496d5ce97f7960eed
- [ ] Ни один существующий test не изменён; остальные test-ы файла зелёные.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/library-view.test.tsx` exit 0 (40 passed); diff only adds tests · mac - · e6b97a542c399cffa689366496d5ce97f7960eed
- [ ] `pnpm lint`, `pnpm typecheck` — exit 0; `ci-ok` зелёный на head PR.

## Тесты

- `test/unit/library-view.test.tsx` — критерии 1 и 2 (extend: блоки «Library: days, filter, search, origin», `:394`, и «Library: the tiles near the view take turns to mount», `:683`; образцы `:432` и `:700`)

## Где в коде

- `src/renderer/results/Library.tsx` — `MOUNT_PER_FRAME` (`:69`), `nextFrame` (`:116`), `onFrame` (`:120`, проверка на `:124`), `choose` (`:387`, `null` на `:388`), `ToggleGroup` фильтра (`:438`).
- `src/shared/results/library.ts` — `matchesFilter` (`:53`–`:54`).
- `test/unit/library-view.test.tsx` — `screenshot` (`:48`), `runFrame` (`:208`), `openNearAll` (`:245`), `pressed` (`:284`), `libraryTiles` (`:290`), `mountLibrary` (`:388`), `layOut` (`:691`), test фильтра (`:432`), test очереди (`:700`).

## Итог

- Новый test «pressing the filter that is already pressed keeps it pressed and keeps every tile and row»
  (`test/unit/library-view.test.tsx:452`) открывает Library на All, нажимает уже нажатую «All» и требует, чтобы
  нажатой осталась «All», плитки были те же и строка Code story осталась на месте. С mutant-ом S23-M10 (строка
  `if (next === null) return` в `choose` удалена) рисование падает: `TypeError: Cannot read properties of undefined
  (reading 'includes')`, exit 1. Без mutant-а — exit 0.
- Новый test «with 5 pictures near the view, the first frame mounts 4 and the next frame the last one»
  (`test/unit/library-view.test.tsx:731`) ставит `MOUNT_PER_FRAME + 1` картинок: после первого кадра `<img>` — 4,
  после второго — 5, все плитки с картинкой. С mutant-ом S23-M11 (`> MOUNT_PER_FRAME + 1`) второй кадр не
  запрошен, `<img>` остаётся 4, exit 1. Без mutant-а — exit 0.
- Код верен и сейчас: `src/renderer/results/Library.tsx` не менялся. Существующие test-ы не тронуты; файл — 40 test-ов,
  exit 0. `pnpm typecheck` — exit 0, `pnpm lint` — exit 0.
