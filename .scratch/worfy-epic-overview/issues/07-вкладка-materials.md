# 07: Вкладка Materials — список по видам, открытие на месте, две колонки, «Ask about this», плитки результатов

Type: task
Status: claimed 2026-12-09T05:36Z
Branch: worfy-epic-overview/07
Blocked by: 01, 05
Source: [spec.md](../spec.md), «Ticket-ы», 7; «Решение», 3 (Materials) и 4; «Решено советником» («Где лежат материалы»,
«Ссылки», «Пустые части называются», «Linked machine»); «Связи с другими Epic-ами» (`worfy-results`); решение владельца
«Связь с `worfy-results` — да»; «Решения по test-ам», Seam 4; истории 5, 6, 7, 8, 19; «Волны», Wave 4

Кто: агент. Глубина ревью — `medium`.

## Что происходит

- Список материалов и их вид даёт канал Ticket-а 04.
- Сейчас материалы открываются снаружи: `shell.openInEditor` и `shell.openExternal` (`src/shared/ipc/shell.ts`,
  `src/main/ipc/shell.ts`).
- Epic `worfy-results` влит, кроме приёмки: Results и Library есть (`src/renderer/project-panel/Results.tsx`,
  `src/renderer/project-panel/results-tiles.ts`, `src/renderer/results/Library.tsx`); фильтр Library — по виду
  результата (`LibraryFilter`, `src/shared/results/library.ts`), по Epic-у фильтра нет. Ряд плиток в Materials и фильтр по
  Epic-у в Library добавляет этот Epic (правило «добавляет тот, что пойдёт вторым»).
- Как показывать PDF — итог spike-а, Ticket 01.

## Что строить

1. Материалы по видам: черновик Product Session, разбор критика, ADR, заметки, прототипы, картинки, файлы папки Epic-а.
   Материал «not found» показан с путём и причиной.
2. **Открытие на месте:** markdown (`Markdown.tsx`), картинки, текст и код (только чтение, моноширинный шрифт). PDF —
   как решил Ticket 01: внутри или кнопкой «Open in browser». Прототип `.html` — пока кнопкой «Open in browser»; живой
   показ — Ticket 08.
3. **Две колонки:** материал можно поставить рядом со spec-ом или раскрытым Ticket-ом; ширина колонок меняется,
   закрытие колонки возвращает одну.
4. **«Ask about this»** передаёт путь файла в поле ввода разговора с Orchestrator-ом (как вложение или ссылка — решает
   implementer по `src/renderer/session/attach-files.ts`) и открывает разговор; сам ничего не отправляет.
5. «Open in editor» и «Open in browser» — запасные действия у каждого материала.
6. **Связь с `worfy-results`:** ряд плиток результатов Epic-а (те же плитки, что в Results) и «View all in Library»,
   который открывает Library с фильтром по этому Epic-у; фильтр по Epic-у появляется и в самой Library.
7. Код продукта (ссылки на `src/…`) открывается только для чтения.

## Где в коде

- `src/renderer/epic-overview/` — вкладка Materials и просмотр материала (новые файлы, имена — предложение)
- `src/renderer/markdown/Markdown.tsx`, `src/renderer/markdown/CodeBlock.tsx`
- `src/renderer/session/attach-files.ts`, `src/renderer/session/navigation.ts` (`openOrchestrator`)
- `src/renderer/project-panel/Results.tsx`, `src/renderer/project-panel/results-tiles.ts`
- `src/renderer/results/Library.tsx`, `src/renderer/results/library-store.ts`, `src/shared/results/library.ts`
- `src/shared/ipc/shell.ts`, `src/main/ipc/shell.ts` — запасные действия, без изменений, если хватает
- `test/unit/epic-overview-materials.test.tsx` — новый; `test/unit/library-view.test.tsx`, `test/unit/library.test.ts`,
  `test/unit/project-panel-results.test.tsx` — прогнать и дополнить фильтром по Epic-у

## Test-ы

- Component test-ы Seam 4: список по видам, «not found», открытие markdown, картинки, текста и кода на месте, две
  колонки, «Ask about this» кладёт путь в поле разговора и ничего не отправляет, axe.
- Unit test-ы: фильтр Library по Epic-у, ряд плиток результатов Epic-а.

## Готово, когда

- [ ] Component test: материалы по видам; ссылка на несуществующий файл — «not found» с путём.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/epic-overview-materials.test.tsx` exit 0 · mac - · 3c5ffff9205927657155b31e97ef1c5245625a6b
- [ ] Component test: markdown, картинка, текст и код открываются на месте; код только для чтения.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/epic-overview-materials.test.tsx` exit 0 · mac - · 3c5ffff9205927657155b31e97ef1c5245625a6b
- [ ] Component test: материал рядом со spec-ом в две колонки; закрытие колонки.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/epic-overview-materials.test.tsx` exit 0 · mac - · 3c5ffff9205927657155b31e97ef1c5245625a6b
- [ ] Component test: «Ask about this» — путь файла в поле ввода разговора с Orchestrator-ом, сообщение не отправлено.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/epic-overview-materials.test.tsx` exit 0 · mac - · 3c5ffff9205927657155b31e97ef1c5245625a6b
- [ ] Unit test: Library с фильтром по Epic-у; ряд плиток и «View all in Library» открывает Library с этим фильтром.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/library.test.ts test/unit/library-view.test.tsx test/unit/project-panel-results.test.tsx test/unit/epic-overview-materials.test.tsx` exit 0 · mac - · 3c5ffff9205927657155b31e97ef1c5245625a6b
- [ ] PDF ведёт себя так, как записано в «Итог» Ticket-а 01.
- [ ] `pnpm lint`, `pnpm typecheck`, `pnpm test` — exit 0; `ci-ok` зелёный на head PR.

## Итог

Вкладка Materials сделана в `src/renderer/epic-overview/MaterialsTab.tsx`. Правила вкладки лежат в `materials.ts`,
«Ask about this» — в `ask-about.ts`. В общий вид `EpicOverview.tsx` вкладка встала несколькими строками.

- **Список по видам.** Группы идут в таком порядке: черновики Product Session, разборы критика, ADR, заметки,
  прототипы, картинки, PDF, файлы папки Epic-а. У материала «not found» видны путь, слово «not found» и причина: «нет
  файла ADR с этим номером», «ссылка — не путь файла» или «нет такого файла внутри корня Ticket-ов и Workflow folder».
  Такой материал ничего не открывает.
- **Открытие на месте, только чтение.** Markdown рисует единственный renderer приложения. Текст и код показаны
  блоком моноширинного шрифта с Copy. SVG показан как `<img>` из своего текста, а `<img>` скриптов не запускает. Всё это
  читается каналом `epic.material` (Ticket 04), второго reader-а нет. Ссылка внутри материала ведёт только на
  найденный материал, остальные показаны как «(not found)».
- **Картинки.** Канал `epic.material` бинарные файлы не читает (`src/main/ipc/epic.ts`, `readMaterial`), а править его
  бриф запретил. Поэтому на месте показаны только картинки папки `evidence/` Epic-а. Их отдаёт уже существующий адрес
  Evidence (`worfy-image:`, `evidenceFileAt`) из commit-а, с которого прочитан обзор. Остальные картинки открываются
  кнопкой «Open in default app» через `shell.openInEditor` с его проверками.
- **PDF — снаружи, кнопкой «Open in default app».** «Итог» Ticket-а 01 предлагает показывать PDF внутри: `<webview>`
  на своём partition, своя схема и третий partition в `will-attach-webview` (`src/main/window.ts`). Это код main вне
  следа Ticket-а. Бриф велит открывать файлы только через `shell.openInEditor`, а проверить показ можно только e2e на
  собранном приложении, который локально запускать нельзя. «Итог» Ticket-а 01 сам называет этот запасной путь
  («Если и он не заработает — PDF снаружи»). Пункт 6 остаётся открытым: показ PDF внутри — отдельный Ticket.
- **Прототип `.html`** открывается кнопкой «Open in browser» через тот же `shell.openInEditor`. Живой показ — Ticket 08.
- **Две колонки.** «Beside the spec» и список «Beside a Ticket» ставят материал рядом со spec-ом или с полным текстом
  Ticket-а (`tickets.read`). Ширину меняет divider кита (`SplitDivider`). «Close» любой колонки оставляет одну. Колонка
  материала при этом стоит на месте и заново не читается.
- **«Ask about this»** дописывает путь файла ссылкой в черновик поля ввода Orchestrator-а (`session/drafts.ts`) и
  открывает разговор (`openOrchestrator`). Ничего не отправляется. Путь передаётся ссылкой, а не вложением: вложение в
  `attach-files.ts` — это байты из `File`, который человек вставил сам, а у обзора есть только путь.
- **Связь с `worfy-results`.** Ряд «Results of this Epic» показывает до четырёх плиток Epic-а теми же плитками, что
  Results (`epicTiles` в `results-tiles.ts`, `ResultTileButton`). «View all in Library» открывает Library с фильтром
  по Epic-у. В самой Library появилось поле «Epic»: «All Epics» или один Epic (`matchesEpic`, `libraryEpics` в
  `src/shared/results/library.ts`).
- Feature pages: правлены английские `docs/features/epic-frames.md` и `docs/features/results.md`, русские — нет
  (ADR-0088).

Проверено: `node scripts/vitest-electron.mjs` на 9 файлах test-ов, которые импортируют тронутые модули, — exit 0,
289 test-ов. `pnpm typecheck` — exit 0, `pnpm lint` — exit 0. Gate и полный `pnpm test` не запускались: так велел бриф.
Mutant-ы красные: `matchesEpic` всегда `true` — 4 test-а; «Ask about this» не пишет черновик — 2; ссылка материала
ведёт и на ненайденный файл — 1.

Не проверено: живое окно. Приложение не запускалось, e2e нет. На Linked machine картинка Evidence идёт без метки
Machine и, скорее всего, не загрузится; тогда вкладка пишет «did not load» и оставляет «Open in default app».
