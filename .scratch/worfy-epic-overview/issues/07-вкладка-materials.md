# 07: Вкладка Materials — список по видам, открытие на месте, две колонки, «Ask about this», плитки результатов

Type: task
Status: done 2026-12-09T09:32Z
PR: #2828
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
- Переделка по брифу (картинки и PDF на месте): `src/shared/ipc/epic.ts`, `src/main/ipc/epic.ts` — каналы
  `epic.image`, `epic.pdf.open`, `epic.pdf.close`; `src/main/epic/pdf-viewer.ts` — новый; `src/main/browser/attach-policy.ts`
  (`pdfAttachRefusal`); `src/main/window.ts` — только ветки `will-attach-webview` и guest-а PDF; `src/main/schemes.ts`;
  `src/main/workflow/main-ref.ts` — export `catFile`; test-ы `test/contract/epic-read.test.ts`,
  `test/contract/epic-pdf-viewer.test.ts` (новый), `test/contract/web-policy.test.ts`, `test/unit/webview-attach-policy.test.ts`,
  реестры `test/contract/image-protocol.test.ts`, `test/contract/main-ipc-wiring.test.ts`, `test/unit/link-access.test.ts`

## Test-ы

- Component test-ы Seam 4: список по видам, «not found», открытие markdown, картинки, текста и кода на месте, две
  колонки, «Ask about this» кладёт путь в поле разговора и ничего не отправляет, axe.
- Unit test-ы: фильтр Library по Epic-у, ряд плиток результатов Epic-а.

## Готово, когда

- [ ] Component test: материалы по видам; ссылка на несуществующий файл — «not found» с путём.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/epic-overview-materials.test.tsx` exit 0 · mac - · 3c5ffff9205927657155b31e97ef1c5245625a6b
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/epic-overview-materials.test.tsx` exit 0 · mac - · bc79f1190f9902f8d14e9a26194b6511e7268820
  - evidence: review pass · PR #2828 · - - · a563aba3fdc7a9b00a1cb44e0689ce896f933238
- [ ] Component test: markdown, картинка, текст и код открываются на месте; код только для чтения.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/epic-overview-materials.test.tsx` exit 0 · mac - · 3c5ffff9205927657155b31e97ef1c5245625a6b
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/epic-overview-materials.test.tsx test/contract/epic-read.test.ts` exit 0 · mac - · bc79f1190f9902f8d14e9a26194b6511e7268820
  - evidence: review pass · PR #2828 · - - · a563aba3fdc7a9b00a1cb44e0689ce896f933238
- [ ] Component test: материал рядом со spec-ом в две колонки; закрытие колонки.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/epic-overview-materials.test.tsx` exit 0 · mac - · 3c5ffff9205927657155b31e97ef1c5245625a6b
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/epic-overview-materials.test.tsx` exit 0 · mac - · bc79f1190f9902f8d14e9a26194b6511e7268820
  - evidence: review pass · PR #2828 · - - · a563aba3fdc7a9b00a1cb44e0689ce896f933238
- [ ] Component test: «Ask about this» — путь файла в поле ввода разговора с Orchestrator-ом, сообщение не отправлено.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/epic-overview-materials.test.tsx` exit 0 · mac - · 3c5ffff9205927657155b31e97ef1c5245625a6b
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/epic-overview-materials.test.tsx` exit 0 · mac - · bc79f1190f9902f8d14e9a26194b6511e7268820
  - evidence: review pass · PR #2828 · - - · a563aba3fdc7a9b00a1cb44e0689ce896f933238
- [ ] Unit test: Library с фильтром по Epic-у; ряд плиток и «View all in Library» открывает Library с этим фильтром.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/library.test.ts test/unit/library-view.test.tsx test/unit/project-panel-results.test.tsx test/unit/epic-overview-materials.test.tsx` exit 0 · mac - · 3c5ffff9205927657155b31e97ef1c5245625a6b
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/library.test.ts test/unit/library-view.test.tsx test/unit/project-panel-results.test.tsx test/unit/epic-overview-materials.test.tsx` exit 0 · mac - · bc79f1190f9902f8d14e9a26194b6511e7268820
  - evidence: review pass · PR #2828 · - - · a563aba3fdc7a9b00a1cb44e0689ce896f933238
- [ ] PDF ведёт себя так, как записано в «Итог» Ticket-а 01.
  - evidence: review pass · PR #2828 · - - · a563aba3fdc7a9b00a1cb44e0689ce896f933238
- [ ] `pnpm lint`, `pnpm typecheck`, `pnpm test` — exit 0; `ci-ok` зелёный на head PR.
  - evidence: ci-check pass · https://github.com/IDSAD-XL/worfy/actions/runs/48257353076/job/148165232187 · ci - · a563aba3fdc7a9b00a1cb44e0689ce896f933238

## Итог

Вкладка Materials сделана в `src/renderer/epic-overview/MaterialsTab.tsx`. Правила вкладки лежат в `materials.ts`,
«Ask about this» — в `ask-about.ts`. В общий вид `EpicOverview.tsx` вкладка встала несколькими строками.

- **Список по видам.** Группы идут в таком порядке: черновики Product Session, разборы критика, ADR, заметки,
  прототипы, картинки, PDF, файлы папки Epic-а. У материала «not found» видны путь, слово «not found» и причина: «нет
  файла ADR с этим номером», «ссылка — не путь файла» или «нет такого файла внутри корня Ticket-ов и Workflow folder».
  Такой материал ничего не открывает.
- **Открытие на месте, только чтение.** Markdown рисует единственный renderer приложения. Текст и код показаны
  блоком моноширинного шрифта с Copy. Всё это читается каналом `epic.material` (Ticket 04), второго reader-а нет.
  Ссылка внутри материала ведёт только на найденный материал, остальные показаны как «(not found)».
- **Картинки — на месте, любые в границе чтения** (переделка после брифа rework). Новый канал `epic.image`
  (`src/shared/ipc/epic.ts`, `project`/`read`) отдаёт байты `.png`, `.jpg`, `.gif`, `.webp`, `.avif`, `.bmp` или `.svg`
  в base64 с media type. Граница та же, что у `epic.material` (`bytesOf` в `src/main/ipc/epic.ts`): корень Ticket-ов
  и Workflow folder, настоящий путь, symlink в commit-е — не файл, ссылка `.png` на текст отказана. Предел — 4 МБ; в
  Full mode размер берётся из `git ls-tree -l` до чтения байтов. Вкладка делает из байтов object URL для `<img>`, а
  `<img>` скриптов не запускает, SVG тоже. Окно Linked machine читает картинку на Machine Project-а, как и тексты:
  канал идёт через `linked.invoke`. Прежний показ только картинок `evidence/` через `worfy-image:` убран. `.ico`
  по-прежнему открывается кнопкой «Open in default app».
- **PDF — внутри, как предлагает «Итог» Ticket-а 01.** `<webview>` на своём in-memory partition `worfy-pdf-viewer`
  (`PDF_PARTITION`). Он прикрепляется только по адресу PDF, который открывает его окно, и только со стенами просмотрщика
  прототипов: без preload и Node, `sandbox`, `contextIsolation`, без `allowpopups` и без атрибута `plugins`
  (`pdfAttachRefusal` в `src/main/browser/attach-policy.ts`, ветка в `will-attach-webview` в `src/main/window.ts`).
  Схема `worfy-pdf` обслуживается только на сессии этого partition (`src/main/epic/pdf-viewer.ts`). Она отдаёт байты
  открытого просмотрщика и больше ничего: другой token, другое имя, закрытый просмотрщик и ушедшее окно получают 404.
  Сессия пропускает только эту схему и то, что грузит сам просмотрщик Chromium; разрешения и загрузки отказаны.
  Главный фрейм не уходит с адреса PDF, окно не открывается. Байты читает `epic.pdf.open` (`local`) в той же
  границе, до 20 МБ, и только если файл начинается с `%PDF-`. `webPreferences` главного окна не менялись. «Open in
  default app» остаётся запасным действием: при отказе main и в окне Linked machine (просмотрщик принадлежит своей
  Machine).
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

Переделка (картинки и PDF): сначала test-ы, красные до кода. `webview-attach-policy` и новый
`test/contract/epic-pdf-viewer.test.ts` — exit 1, 4 упавших и модуль не найден; `epic-read` — exit 1, 3 упавших;
`epic-overview-materials` на старом коде вкладки — exit 1, 7 упавших. После кода — 46 файлов test-ов тронутых
модулей, exit 0, 1480 test-ов. `pnpm typecheck` и `pnpm lint` — exit 0. Mutant-ы красные: без проверки атрибута
`plugins`; схема отдаёт PDF по любому адресу; без предела размера в Full mode; без проверки расширения настоящего файла;
вкладка не закрывает просмотрщик.

Второй раунд переделки (ревью high). Картинка показывается, только если её байты совпадают с видом файла
(`bytesArePicture`: сигнатуры PNG, JPEG, GIF, WebP, AVIF, BMP; SVG — текст с элементом `<svg`). Новые test-ы:
- в `test/contract/web-policy.test.ts` — блок «installWebPolicy: the PDF viewer»;
- главный фрейм PDF не уходит на `data:`, `chrome:` и другой файл того же token;
- guest чужого окна остановлен;
- файл больше 4 МБ отказан до чтения байтов: `git cat-file` не вызывается.

Каждый test красный на своём mutant-е:
- ветка guest-а в `window.ts` заменена на `void 0`;
- ветка attach без `disableDialogs` и `attaching`;
- `const allowed = pdfRequestAllowed(details.url)`;
- без проверки окна guest-а;
- без проверки размера из `ls-tree`;
- без проверки сигнатуры.

23 файла test-ов тронутых модулей — exit 0, 488 test-ов. `pnpm typecheck` — exit 0.

Не проверено: живое окно. Приложение не запускалось, e2e нет. Показ PDF просмотрщиком Chromium по своей схеме
`worfy-pdf` на macOS и Windows не проверен: «Итог» Ticket-а 01 тоже оставил это открытым (`stream` у схемы стоит, CORS
и fetch — нет). Это первая проверка пункта 6 — e2e на собранном приложении. Если схема не заработает, запасной путь
из «Итог» Ticket-а 01 — `<webview>` с `file://` только этого файла.
