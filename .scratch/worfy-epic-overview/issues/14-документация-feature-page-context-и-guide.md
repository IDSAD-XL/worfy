# 14: Документация — feature page EN и RU, термин в CONTEXT.md, статья Guide

Type: task
Status: done 2026-12-09T13:42Z
PR: #2857
Branch: worfy-epic-overview/14
Blocked by: 06, 07, 08, 09, 11, 12, 13
Source: [spec.md](../spec.md), «Ticket-ы», 14; «Решение»; «Решено советником» («Имя»); «Волны», Wave 6

Кто: агент. Глубина ревью — `medium`.

## Что происходит

- Английские страницы Feature правят Ticket-ы своего поведения (ADR-0088); перевод в `docs/features/ru/` в PR с
  поведением не считается и отстаёт.
- Страницы об обзоре Epic-а нет. Ticket в focus mode описывает `docs/features/workflow.md`, рамку Epic-а —
  `docs/features/epic-frames.md`, Results и Library — `docs/features/results.md`, панель Project-а —
  `docs/features/project-panel.md`.
- Термина «Epic overview» в глоссарии `CONTEXT.md` нет.
- Guide — Topic-и в `src/renderer/guide/topics/<id>/`, реестр — `src/shared/guide/registry.ts`.

## Что строить

1. Feature page `docs/features/epic-overview.md` (имя — предложение) и перевод `docs/features/ru/epic-overview.md`: вид
   на всё окно, входы, вкладки, материалы и открытие на месте, прототип вживую и права его страницы, правка по
   разделам в Full mode («not in main yet», «Save» → docs PR) и в Silent mode (запись в Workflow folder со сверкой
   версии), «Undo», что только для чтения, Linked machine, большие Epic-и; оглавление — `docs/features/README.md`.
2. Поправить `docs/features/workflow.md`, `docs/features/epic-frames.md`, `docs/features/results.md` (фильтр Library по
   Epic-у, прототип из материалов), `docs/features/project-panel.md` и их пары в `docs/features/ru/`.
3. `CONTEXT.md`: термин Epic overview.
4. Статья Guide об обзоре Epic-а: новый Topic или раздел Topic-а `workflow` — выбор в «Итог».

## Где в коде

- `docs/features/epic-overview.md`, `docs/features/ru/epic-overview.md` (новые)
- `docs/features/README.md`, `docs/features/workflow.md`, `docs/features/epic-frames.md`, `docs/features/results.md`,
  `docs/features/project-panel.md` и их пары в `docs/features/ru/`
- `CONTEXT.md`
- `src/shared/guide/registry.ts`, `src/renderer/guide/topics/` (`workflow` или новый Topic)

## Test-ы

`node scripts/check-feature-docs.mjs` и test-ы Guide в `pnpm test` (`test/unit/check-feature-docs.test.ts`,
`test/unit/guide-content.test.tsx`, `test/unit/guide-lag.test.ts`).

## Готово, когда

- [ ] Страницы en и ru говорят одно и то же; `node scripts/check-feature-docs.mjs` — exit 0.
  - evidence: test-run pass · `node scripts/check-feature-docs.mjs` exit 0 · mac - · 93ee8484315310a8c5c1a833dacc044289bacac2
  - evidence: review pass · PR #2857 · - - · 5c7229b877b9103b325c4ab7bef48005d47e4e09
- [ ] Страницы Workflow, Epic frames, Results и Project panel описывают новые входы и связи.
  - evidence: commit pass · worfy-epic-overview/14: the Epic overview page in English and Russian, its term and its part of the Guide · - - · 93ee8484315310a8c5c1a833dacc044289bacac2
  - evidence: review pass · PR #2857 · - - · 5c7229b877b9103b325c4ab7bef48005d47e4e09
- [ ] В `CONTEXT.md` есть Epic overview.
  - evidence: commit pass · worfy-epic-overview/14: the Epic overview page in English and Russian, its term and its part of the Guide · - - · 93ee8484315310a8c5c1a833dacc044289bacac2
  - evidence: review pass · PR #2857 · - - · 5c7229b877b9103b325c4ab7bef48005d47e4e09
- [ ] Статья Guide есть в en и ru; test-ы Guide зелёные.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/guide-content.test.tsx test/unit/guide-lag.test.ts test/unit/check-feature-docs.test.ts` and 12 more Guide and feature-page test files exit 0 · mac - · 93ee8484315310a8c5c1a833dacc044289bacac2
  - evidence: review pass · PR #2857 · - - · 5c7229b877b9103b325c4ab7bef48005d47e4e09
- [ ] `pnpm lint`, `pnpm typecheck`, `pnpm test` — exit 0; `ci-ok` зелёный на head PR.
  - evidence: ci-check pass · https://github.com/IDSAD-XL/worfy/actions/runs/48309481657/job/148342101803 · ci - · 5c7229b877b9103b325c4ab7bef48005d47e4e09

## Итог

Обзор Epic-а получил свою Feature page и статью в Guide; страницы, которые его касаются, ведут на неё.

- **Feature page** — `docs/features/epic-overview.md` и перевод `docs/features/ru/epic-overview.md` (`same-pr`): входы
  таблицей, шапка и строка источника, вкладки Overview, Spec, Tickets, Materials и Work, материалы на месте и прототип
  вживую (права его страницы — ссылкой на prototype viewer в `results.md`), правка по разделам в Full mode и Silent
  mode, ответы «Save», «Undo» до десяти правок, что только для чтения, обновление открытого обзора, большой Epic,
  Linked machine. Строка в оглавлении `docs/features/README.md` и его перевода. Всё сверено с кодом на main `10f35c69`
  (`EpicOverview.tsx`, `SectionEditor.tsx`, `edits-store.ts`, `epic-overview.ts`, `src/main/ipc/epic.ts`,
  `epic-edit.ts`, `save-signal.ts`), а не с планами Ticket-ов: например, в файле в редакторе один раздел, набранный
  текст держится до «Done» или «Discard your text», отказанная запись Silent mode не даёт обычного «Edit», текст и код
  материалов — только для чтения.
- **Epic frames** — текст обзора (вкладки, правка) переехал из `epic-frames.md` на новую страницу; у рамки остались
  двойной щелчок со ссылкой и строка о вкладке Work у Returns. Строки Implementation и test-ы обзора — тоже на новой
  странице.
- **Workflow, Results, Project panel** — ссылки на новую страницу: двойной щелчок в sidebar (пять вкладок вместо
  устаревших трёх), Focus mode против вкладки Tickets, «View all in Library» и прототип из материалов, имя Epic-а в In
  work. Переводы `epic-frames`, `workflow`, `results` догнали английские страницы (отставали на 7, 2 и 2 commit-а),
  `project-panel` дополнен; у всех `same-pr`.
- **CONTEXT.md** — термин Epic overview после Epic; у Library — поле Epic и вход из Materials.
- **Guide — раздел Topic-а `workflow`, не новый Topic.** Выбор: обзор — вид работы Epic-а, Topic Workflow уже про
  Epic-и и Ticket-ы, а новый Topic требовал бы своих Scene и Flow без нового смысла. В `en.json` и `ru.json` — абзац
  summary, абзац Under the hood, три файла, строка limits; в `topic.json` — источник `docs/features/epic-overview.md`;
  в реестре — ключи «epic overview» и «spec» для Command palette. SHA источника — `10f35c69`, основа ветки: commit
  самой страницы до merge неизвестен, поэтому `scripts/guide-lag.mjs` покажет один commit отставания — commit этого PR.

Test-ы: `test/unit/guide-content.test.tsx` — три новых (Topic Workflow сверен со страницей обзора, у неё есть перевод;
оба текста называют Epic overview; Command palette находит Topic по «epic overview»), до правки все три красные.
Mutant-ы — красные: без источника в `topic.json`, без ключа в реестре, без имени в абзаце `ru.json`. Прогнаны все 15
файлов test-ов Guide и Feature pages — 321 test, exit 0; `pnpm typecheck` и `pnpm lint` — exit 0.
