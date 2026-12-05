# 05: Results в панели — плитки Evidence, рисованные плитки, детали, картинка в In work

Type: task
Status: done 2026-12-05T19:35Z
PR: #2692
Branch: worfy-results/05
Blocked by: 03
Source: [spec.md](../spec.md), «Ticket-ы», 05; «Решение», 1; «Решено советником» («Results», «Открыть», «Linked
machine»); «Решения по реализации» («Модули» → окно); «Решения по test-ам», Seam 1 и Seam 3; решения владельца Q26, Q28,
Q30, Q56; истории 1, 2, 4, 5, 6, 7, 13, 21, 22, 23; «Волны», Wave 3; просьба Product Session
[для Orchestrator-а](../../../docs/product/claude-projects-parity/для-orchestrator-а-worfy-results.md), пункт 2

Кто: агент. Глубина ревью — `medium`.

## Что происходит

- Панель Project-а строит Epic `worfy-project-panel`: вкладка Work с разделами Needs you (его Ticket 07) и In work
  (Ticket 05), каркас — Ticket 03. Место между ними оставлено под Results.
- `Blocked by:` держит только Ticket-ы своего Epic-а (`harness/bin/TICKETS.md`, «Unblocked»): без `Status: blocked`
  `epic-status` показал бы этот Ticket готовым, как только влит Ticket 03.
- Список результатов — Ticket 03; файлы Evidence из commit-а — Ticket 04 (Results его больше не ждёт).
- Картинок Card-ов и прототипов ещё нет (Ticket-ы 07 и 08): у них рисованные плитки.

## Что строить

1. Раздел Results вкладки Work между Needs you и In work.
2. Плитки — только результаты с картинкой, новейшие первыми: 4 (сетка 2×2) или один ряд из двух, когда просьб больше
   одной (Q30). Скриншоты одного Ticket-а — одна плитка с «+N»; тема картинки — тема worfy; у клипа — первый кадр со
   знаком ▶.
3. Пока картинки нет — рисованная плитка: значок вида и название.
4. Если за 7 дней ничего с картинкой не появилось, плиток нет: остаётся заголовок (с «View all», когда есть Library —
   Ticket 06).
5. Открыть: Card — детали в панели (картинка, Open on Canvas; Pin добавит Ticket 09); скриншот — поверх окна, клип
   играет, как сейчас; Code story — её вид; прототип — в программе по умолчанию с тем же вопросом, что сейчас.
6. В строке In work — картинка результата её Ticket-а, если она есть.
7. Linked machine: плитка «Preview on the other Machine» вместо картинки.
8. Плитки проходятся клавиатурой; screen reader слышит вид, название и время.

## Где в коде

- `src/renderer/project-panel/` — раздел Results (новый файл; `Results.tsx` — имя-предложение); строка In work
- `src/renderer/canvas/nodes/EvidencePreview.tsx` — просмотр скриншота и клипа поверх окна
- `src/renderer/stories/open.ts`, `src/main/ipc/shell.ts` — открыть Code story и прототип
- `src/renderer/canvas/show-node.ts` — Open on Canvas
- `test/unit/project-panel-results.test.tsx` (новый)

## Готово, когда

- [ ] Unit test-ы: выбор плиток, один ряд и сетка 2×2, 7 дней тишины, «+N».
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/project-panel-results.test.tsx` exit 0 · mac - · 0974e2de6e8a4b9037d1af6518c2e88d0f91c5da
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/project-panel-results.test.tsx` exit 0 · mac - · b6cda2a5673d93365e22fdfce728aa10304d45f9
  - evidence: review pass · PR #2692 · - - · be9906668ab3e9f60b7877a8f4f2bbd6eb0dd0fd
- [ ] Component test: плитка с картинкой и рисованная; клип со знаком ▶; Project без Code stories и Evidence — Results
      только с тем, что есть.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/project-panel-results.test.tsx` exit 0 · mac - · 0974e2de6e8a4b9037d1af6518c2e88d0f91c5da
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/project-panel-results.test.tsx` exit 0 · mac - · b6cda2a5673d93365e22fdfce728aa10304d45f9
  - evidence: review pass · PR #2692 · - - · be9906668ab3e9f60b7877a8f4f2bbd6eb0dd0fd
- [ ] Component test: открытие каждого вида — Card в деталях, скриншот поверх окна, Code story в её виде, прототип в
      программе по умолчанию.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/project-panel-results.test.tsx` exit 0 · mac - · 0974e2de6e8a4b9037d1af6518c2e88d0f91c5da
  - evidence: review pass · PR #2692 · - - · be9906668ab3e9f60b7877a8f4f2bbd6eb0dd0fd
- [ ] Component test: картинка результата в строке In work.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/project-panel-results.test.tsx` exit 0 · mac - · 0974e2de6e8a4b9037d1af6518c2e88d0f91c5da
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/project-panel-results.test.tsx` exit 0 · mac - · b6cda2a5673d93365e22fdfce728aa10304d45f9
  - evidence: review pass · PR #2692 · - - · be9906668ab3e9f60b7877a8f4f2bbd6eb0dd0fd
- [ ] Component test: окно Linked machine — «Preview on the other Machine» вместо картинок.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/project-panel-results.test.tsx` exit 0 · mac - · 0974e2de6e8a4b9037d1af6518c2e88d0f91c5da
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/project-panel-results.test.tsx` exit 0 · mac - · b6cda2a5673d93365e22fdfce728aa10304d45f9
  - evidence: review pass · PR #2692 · - - · be9906668ab3e9f60b7877a8f4f2bbd6eb0dd0fd
- [ ] `pnpm lint`, `pnpm typecheck`, `pnpm test` — exit 0; `ci-ok` зелёный на head PR.
  - evidence: ci-check pass · https://github.com/IDSAD-XL/worfy/actions/runs/47558590915/job/145799940488 · ci - · be9906668ab3e9f60b7877a8f4f2bbd6eb0dd0fd

## Итог

Раздел Results вкладки Work панели Project-а, между Needs you и In work; список — тот, что строит main (Ticket 03).

- **Что показывает** — `src/renderer/project-panel/results-tiles.ts`, чистые функции: `shownTiles` берёт плитки
  `resultTiles` (Ticket 03: Code story плиткой не бывает, скриншоты одного Ticket-а — одна плитка с `more`), четыре для
  сетки 2×2 или две для одного ряда (`resultsLayoutOf`: ряд, когда просьб больше одной, Q30); новейшая плитка старше 7
  дней — плиток нет. `ticketPicture` — картинка строки In work; `tileLabel` — что слышит screen reader (вид, название,
  время, «N more screenshots»).
- **Список в окне** — `results-store.ts`: `results.get` при первом участнике (Results или In work), `results.changed`
  дальше, `results.close`, когда уходит последний; список, за которым никто не следит, не хранится.
- **Картинка** — `ResultPicture.tsx`: скриншот из store Evidence с commit-ом строки (Ticket 04), тёмный снимок — через
  `<source media="(prefers-color-scheme: dark)">`; клип — `<video preload="metadata">` и ▶; Card и прототип —
  рисованная плитка (значок вида и название); файл, который не загрузился, — тоже рисованная; окно Linked machine —
  «Preview on the other Machine». Там же `CardDetail`: картинка, когда менялась, к какому Ticket-у привязана, Session,
  Open on Canvas.
- **Открыть** — `open-result.tsx` (`openResult`) и `results-actions.ts`: Card — детали вместо разделов, «← Work» назад;
  Open on Canvas — Canvas по центру на её Node, спрятанный или в архиве сначала возвращается (`showNode`), как команда
  «go to» палитры; скриншот — `ImageOverlay` поверх окна, в теме worfy; клип — новый `ClipOverlay` в
  `src/renderer/canvas/nodes/EvidencePreview.tsx` (без звука, с controls); прототип — `shell.openInEditor`, вопрос
  задаёт main, как для любого `.html`; Code story — `openStoryFile` (файл) или `stories.saved` и `openMadeStory`
  (кнопкой). В окне Linked machine прототип, скриншот и клип показывают toast «File is on <Machine>».
- **In work** — `InWorkList` получил `pictureOf`; строка с картинкой ставит её слева от названия.
- Feature page `docs/features/sessions.md` — абзац о Results и строка таблицы файлов; было «The next section is In
  work», стало верно.
- Tests: `test/unit/project-panel-results.test.tsx` (26). Сначала test-ы были красными: 17 из 26 (на macOS без учёта
  регистра `./Results` находил `results.ts` — модуль переименован в `results-tiles.ts`), потом 5 (Project id без
  метки Project-а не даёт адреса Evidence). Файл test-ов написан после первого наброска кода, а не до него.
- Mutant-ы (8), все красные: ряд уже при одной просьбе; без правила 7 дней; без `<source>` тёмной темы; прототип
  открывается и в окне Linked machine; нет `results.close`; картинка In work без сверки номера Ticket-а; Node Card-а
  только по id Node-а (без `data.cardId`); скриншот поверх окна без выбора темы.
- Второй круг (ревью PR #2692, r1), четыре находки:
  - `docs/features/sessions.md`: «Preview on the other Machine» — у плиток и в деталях Card-а; в строках In work окна
    Linked machine картинки нет.
  - `<ResultPicture>` получил `key` — id результата и commit файла (`pictureKey` в `results-tiles.ts`) в плитке и в
    строке In work: картинка, которая не загрузилась, пробуется снова, когда приходит новый результат Ticket-а или тот
    же из нового commit-а. Два новых component test-а были красными до правки.
  - Component test: `fireEvent.error` на `img` и на `video` — рисованная плитка; mutant-ы без `setBroken(true)` у
    каждого красные.
  - Component test: две просьбы, одна уже отправлена — сетка 2×2; mutant `asks.asks.length` вместо `needYouCount`
    красный.
  - Ещё (находка low): test на границе ровно 7 дней; mutant `>=` вместо `>` красный.

Решено по ходу, где Ticket и spec молчат:

- 7 дней считаются по новейшей плитке; если она моложе 7 дней, показываются новейшие плитки, и более старые тоже.
- Card и прототип считаются «с картинкой» и для плиток, и для правила 7 дней: картинка у них будет (Ticket-ы 07, 08),
  пока — рисованная.
- Пока main не ответил, раздела нет; Project вовсе без результатов — заголовок Results без плиток.
- Время на плитке — «3 h ago» под названием; точное время — в `dateTime` элемента `<time>`.
- Картинка строки In work — только из Evidence (скриншот или клип); Card, привязанная к Ticket-у, картинки строке не
  даёт, пока картинок Card-ов нет.
- Скриншот поверх окна — без «Open in default app» (у матрицы Evidence он есть): путь файла от корня Project-а окно из
  списка не знает.
- Card без Node на Canvas: Open on Canvas пишет «No Node on the Canvas shows this Card.», вид не меняется.
- Открытие Code story уже есть в `openResult`, но плиткой Code story не бывает: строка Code stories и Library — Ticket
  06, им этот путь и нужен; test открывает её через `openResult`.
- `test/unit/project-panel-needs-you.test.tsx` вне следа: он перечисляет разделы вкладки Work, Results внесён.
- Перевод `docs/features/ru/` не правился (ADR-0088); полную страницу пишет Ticket 10.
