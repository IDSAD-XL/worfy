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
- [ ] Component test: markdown, картинка, текст и код открываются на месте; код только для чтения.
- [ ] Component test: материал рядом со spec-ом в две колонки; закрытие колонки.
- [ ] Component test: «Ask about this» — путь файла в поле ввода разговора с Orchestrator-ом, сообщение не отправлено.
- [ ] Unit test: Library с фильтром по Epic-у; ряд плиток и «View all in Library» открывает Library с этим фильтром.
- [ ] PDF ведёт себя так, как записано в «Итог» Ticket-а 01.
- [ ] `pnpm lint`, `pnpm typecheck`, `pnpm test` — exit 0; `ci-ok` зелёный на head PR.
