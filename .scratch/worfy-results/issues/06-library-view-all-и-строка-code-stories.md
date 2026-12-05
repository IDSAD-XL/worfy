# 06: Library, «View all» и строка Code stories под плитками

Type: task
Status: done 2026-12-05T21:53Z
PR: #2696
Branch: worfy-results/06
Blocked by: 05
Source: [spec.md](../spec.md), «Ticket-ы», 06; «Решение», 1 и 2; «Решено советником» («Results» — строка Code stories;
«Library»; «Linked machine»); «Решения по test-ам», Seam 1 и Seam 3; решение владельца Q56; истории 2, 3, 15, 16, 17,
18, 22; «Волны», Wave 4

Кто: агент. Глубина ревью — `medium`.

## Что происходит

- Code stories появляются по 10–27 в день (замер spec-а); плитками они вытеснили бы всё остальное, поэтому они —
  одной строкой под плитками и строками в Library (Q56).
- Command palette — `src/renderer/palette/commands.ts`.

## Что строить

1. Под плитками Results — строка «N Code stories since yesterday →»: счёт от начала вчерашнего дня; когда их нет,
   строки нет. Строка и «View all» появляются вместе с Library.
2. Library — слой поверх окна, Esc закрывает. Открывается из «View all», из строки Code stories (сразу с фильтром Code
   stories) и из Command palette, в том числе на Canvas. Новой View button нет.
3. По дням: сверху плитки, под ними Code stories строками — название, PR, Ticket.
4. Фильтр: All, Cards, Prototypes, Screenshots, Code stories. Поиск — по названию, Ticket-у, PR и Session.
5. У каждого результата — Ticket, PR и Session, из которых он вышел.
6. Сначала 300 новейших, дальше «Show older». Картинки грузятся только видимые.
7. Linked machine: список виден, вместо картинок — placeholder.
8. Library проходится клавиатурой; screen reader слышит вид, название и время.

## Где в коде

- `src/renderer/results/` (новая папка; `Library.tsx` — имя-предложение)
- `src/shared/results/` (новая папка Ticket-а 03) — дни, фильтр и поиск (чистые функции)
- `src/renderer/project-panel/` (новая папка Ticket-а 03 Epic-а `worfy-project-panel`) — строка Code stories и «View all»
- `src/renderer/palette/commands.ts`
- `test/unit/library.test.ts` (новый), `test/unit/library-view.test.tsx` (новый)

## Готово, когда

- [ ] Unit test-ы: счёт Code stories от начала вчерашнего дня; дни Library; фильтр по виду; поиск по названию, Ticket-у,
      PR и Session.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/library.test.ts` exit 0 · mac - · 575641f2dece415bb42ecf2980b1f8c895887f72
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/library.test.ts` exit 0 (r1: topic, America/Santiago) · mac - · 3e5b43896d7088eee4e53b9c57682a29dafa5d5e
  - evidence: review pass · PR #2696 · - - · dd9f2fdaf7d95ee6b0386943760978b7065333cf
- [ ] Component test: строка Code stories открывает Library с фильтром Code stories; «View all» — без фильтра; Esc
      закрывает.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/library-view.test.tsx` exit 0 · mac - · 575641f2dece415bb42ecf2980b1f8c895887f72
  - evidence: review pass · PR #2696 · - - · dd9f2fdaf7d95ee6b0386943760978b7065333cf
- [ ] Component test: Library открывается из Command palette на Canvas.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/library-view.test.tsx` exit 0 · mac - · 575641f2dece415bb42ecf2980b1f8c895887f72
  - evidence: review pass · PR #2696 · - - · dd9f2fdaf7d95ee6b0386943760978b7065333cf
- [ ] Component test: 300 новейших, «Show older» добавляет следующие; картинки грузятся только видимые.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/library-view.test.tsx test/unit/library.test.ts` exit 0 · mac - · 575641f2dece415bb42ecf2980b1f8c895887f72
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/library-view.test.tsx` exit 0 (r1: page reset after Show older) · mac - · 3e5b43896d7088eee4e53b9c57682a29dafa5d5e
  - evidence: review pass · PR #2696 · - - · dd9f2fdaf7d95ee6b0386943760978b7065333cf
- [ ] `pnpm lint`, `pnpm typecheck`, `pnpm test` — exit 0; `ci-ok` зелёный на head PR.
  - evidence: ci-check pass · https://github.com/IDSAD-XL/worfy/actions/runs/47568614522/job/145830335112 · ci - · dd9f2fdaf7d95ee6b0386943760978b7065333cf

## Итог

Library — слой поверх окна со всеми результатами Project-а, и два входа в неё из Results; список — тот же, что строит
main (Ticket 03) и держит окно (`results-store.ts` Ticket-а 05), второго списка нет.

- **Правила** — `src/shared/results/library.ts`, чистые функции: `storiesSinceYesterday` — Code stories от местной
  полуночи вчерашнего дня (`startOfYesterday`; полночь берётся из календарной даты, поэтому день, чьё летнее время
  начинается в полночь, не отрезает первый час у вчерашнего); `libraryDays` — дни по местной дате, новейший первым, в дне плитки
  `resultTiles` Ticket-а 03 (скриншоты одного Ticket-а — одна плитка с «+N») и под ними Code stories; `matchesFilter`;
  `matchesSearch` — каждое слово запроса должно найтись в названии, Ticket-е («worfy-results 06» или
  «worfy-results/06»), PR («#2692»), id Session или теме прототипа (ADR-0120, пункт 4); `libraryView` — фильтр и поиск, затем первые `limit` (300, шаг
  «Show older» — ещё 300) и сколько осталось; `dayLabel` — Today, Yesterday или дата.
- **Слой** — `src/renderer/results/Library.tsx`: модальный Dialog kit-а (Esc закрывает, Tab ходит по кнопкам, фокус
  возвращается), фокус на поле поиска; фильтр — ToggleGroup kit-а; плитка — та же картинка `ResultPicture` Ticket-а 05,
  но только когда плитка попала в вид (IntersectionObserver, запас 200 px; без него — сразу), и картинка остаётся;
  строка Code story — название, Ticket, PR, время. У плитки и строки подписано, откуда результат: Ticket, PR, Session
  (первые 8 знаков), тема прототипа; screen reader слышит вид, название, время, потом происхождение. Открытие — тот же
  `openResult` Ticket-а 05.
- **Как открывается** — `library-store.ts` (`openLibrary(projectId, filter)`): «View all» в заголовке Results, строка
  «N Code stories since yesterday →» под плитками (фильтр Code stories) и команда «Library» палитры
  (`src/renderer/palette/commands.ts`, группа View, есть при открытом Project-е на любом виде, на экране только чтения
  активна). Слой смонтирован один раз в `src/renderer/shell/AppShell.tsx`.
- Feature page `docs/features/sessions.md` — абзац о Results (было «only the heading stays», теперь заголовок с «View
  all» и строка Code stories) и строка таблицы файлов. Полная страница и статья Guide — Ticket 10.
- Tests: `test/unit/library.test.ts` (15) и `test/unit/library-view.test.tsx` (16); до кода оба файла были красными
  (модулей не было). Прогнаны все unit и contract test-ы затронутых модулей — 26 файлов, 607 test-ов, exit 0;
  `pnpm typecheck`, `pnpm lint` — exit 0. `pnpm test` целиком и `ci-ok` — CI на PR.
- Mutant-ы (8), все красные: счёт с начала сегодняшнего дня; Screenshots без клипов; поиск без Session; картинка сразу,
  без IntersectionObserver; без среза 300; строка Code stories открывает без фильтра; host Library игнорирует фильтр;
  Open on Canvas закрывает Library при неудаче, а не при успехе.
- Второй круг (ревью PR #2696, r1), четыре находки:
  - поиск находит прототип по теме Product Session (`origin.topic`), как требует ADR-0120, пункт 4. Unit test был
    красным на коде первого круга;
  - `startOfDay` и `startOfYesterday` берут полночь из календарной даты, а не через `setHours` и `setDate`. Unit test с
    `TZ=America/Santiago` (2026-09-06 начинается в 01:00): сейчас 09-06 10:00, Code story 09-05 00:30 попадает в счёт, её
    день — «Yesterday». На коде первого круга test красный (начало вчера было 01:00);
  - component test: `aria-label` строки Code story — вид, название, время, потом происхождение; mutant без вида и
    времени красный;
  - component test: после «Show older» новый запрос и новый фильтр снова показывают 300; mutant-ы без
    `setLimit(LIBRARY_PAGE)` в поле поиска и в фильтре — каждый красный.
  - Комментарий в начале `Results.tsx` о 7 днях исправлен; feature page называет поиск по теме.

Выборы, где Ticket молчит:

- Фильтр Screenshots держит и клипы Evidence: отдельного фильтра для клипов в списке нет.
- Одна Code story — «1 Code story since yesterday →», не «1 Code stories».
- Детали Card-а из Library открываются внутри Library, «← Library» назад: панели рядом может не быть (Canvas). Code
  story и Open on Canvas уводят в другой вид — Library закрывается за ними; скриншот и клип — поверх Library.
- Поиск — по словам: каждое слово должно найтись хотя бы в одном поле.
- Смена фильтра или запроса возвращает к первым 300.
- Пустой список — «No Results yet.», ничего не нашлось — «Nothing matches.», пока список не прочитан — «Reading the
  Results…».
- Слой смонтирован в `AppShell.tsx`, которого нет в «Где в коде»: команда палитры должна открывать Library и на Canvas,
  где панели нет.
