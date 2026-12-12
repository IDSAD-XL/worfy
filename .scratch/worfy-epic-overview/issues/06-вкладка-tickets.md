# 06: Вкладка Tickets — по волнам, результаты, полный текст на месте, ленивая загрузка, строка агента

Type: task
Status: done 2026-12-09T07:15Z
PR: #2825
Branch: worfy-epic-overview/06
Blocked by: 05
Source: [spec.md](../spec.md), «Ticket-ы», 6; «Решение», 3 (Tickets); «Решено советником» («Большие Epic-и», «Пустые
части называются»); «Связи с другими Epic-ами» (`worfy-agent-activity`); «Решения по test-ам», Seam 4 и Seam 5 (Epic
из 200+ Ticket-ов); «Риски» («Большие Epic-и»); истории 2, 3, 18, 19, 20; «Волны», Wave 4

Кто: агент. Глубина ревью — `medium`.

## Что происходит

- Ticket читается в focus mode, по одному (`docs/features/workflow.md`); текст Ticket-а рисуют
  `src/renderer/canvas/nodes/TicketBody.tsx` и `src/renderer/canvas/nodes/ticket-text.ts`.
- У `worfy-polish` 207 Ticket-ов и 25 768 строк; действует budget main thread (ADR-0116,
  `docs/adr/0116-main-thread-budget.md`), его e2e — `test/e2e/frame-budget.spec.ts`.
- Строку статуса агента у Ticket-а в работе показывает Epic `worfy-agent-activity` (`src/renderer/canvas/ticket-agent-line.ts`);
  он влит, кроме приёмки, — строку на вкладку Tickets добавляет этот Epic.

## Что строить

1. Ticket-ы по волнам из модели Ticket-а 02: номер, title, состояние, PR (ссылка на номер из строки `PR:`), результат
   (`## Итог`, свёрнутый до первых строк) и его время. Нет результата — «No result yet».
2. **Полный текст на месте:** раскрытие Ticket-а грузит его текст отдельным вызовом канала Ticket-а 04 и рисует через
   `Markdown.tsx`; свёрнутый Ticket полного текста не держит.
3. **Ленивая загрузка:** список строится из titles и результатов; длинный список виртуализирован или рисуется
   частями — выбор implementer-а, в пределах budget main thread.
4. У Ticket-а в работе — строка статуса агента, как на Canvas (`ticket-agent-line.ts`).
5. Клавиатура: Ticket-ы проходятся стрелками или Tab, Enter раскрывает; screen reader слышит номер, title, состояние.

## Где в коде

- `src/renderer/epic-overview/` — вкладка Tickets (новый файл, имя — предложение: `TicketsTab.tsx`)
- `src/renderer/canvas/nodes/TicketBody.tsx`, `src/renderer/canvas/nodes/ticket-text.ts`, `src/renderer/canvas/ticket-agent-line.ts`
- `src/renderer/markdown/Markdown.tsx`
- `test/unit/epic-overview-tickets.test.tsx` — новый
- `test/e2e/epic-overview.spec.ts` — случай Epic-а из 200+ Ticket-ов; `test/e2e/frame-budget.ts` — переиспользовать замер

## Test-ы

- Component test-ы: волны, результат и «No result yet», раскрытие грузит текст одного Ticket-а, строка агента у Ticket-а
  в работе, клавиатура, axe.
- e2e: обзор Epic-а из 200+ Ticket-ов (fixture генерируется) открывается и прокручивается в пределах budget main thread.

## Готово, когда

- [ ] Component test: Ticket-ы по волнам с состоянием, PR и результатом; Ticket без `## Итог` — «No result yet».
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/epic-overview-tickets.test.tsx` exit 0 · mac - · b76791bc6cb8b4dd1693508cf556a2fef048af0a
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/epic-overview-tickets.test.tsx` exit 0 · mac - · 04e49f97df5c8399a27ebcdcdcfb044886c219bb
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/epic-overview-tickets.test.tsx` exit 0 · mac - · 9c455da6fe10b78543a3e1965ca65a0ab282f601
  - evidence: review pass · PR #2825 · - - · 4b16cc6747260940fe9ea0f9492ad8286069d0c6
- [ ] Component test: раскрытие Ticket-а — один вызов чтения его текста; свёрнутые Ticket-ы текста не грузят.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/epic-overview-tickets.test.tsx` exit 0 · mac - · b76791bc6cb8b4dd1693508cf556a2fef048af0a
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/epic-overview-tickets.test.tsx` exit 0 · mac - · 04e49f97df5c8399a27ebcdcdcfb044886c219bb
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/epic-overview-tickets.test.tsx` exit 0 · mac - · 9c455da6fe10b78543a3e1965ca65a0ab282f601
  - evidence: review pass · PR #2825 · - - · 4b16cc6747260940fe9ea0f9492ad8286069d0c6
- [ ] Component test: у Ticket-а в работе строка статуса агента; клавиатура и axe — 0 нарушений.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/epic-overview-tickets.test.tsx` exit 0 · mac - · b76791bc6cb8b4dd1693508cf556a2fef048af0a
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/epic-overview-tickets.test.tsx` exit 0 · mac - · 04e49f97df5c8399a27ebcdcdcfb044886c219bb
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/epic-overview-tickets.test.tsx` exit 0 · mac - · 9c455da6fe10b78543a3e1965ca65a0ab282f601
  - evidence: review pass · PR #2825 · - - · 4b16cc6747260940fe9ea0f9492ad8286069d0c6
- [ ] e2e: обзор Epic-а из 200+ Ticket-ов в пределах budget main thread (ADR-0116).
  - evidence: review pass · PR #2825 · - - · 4b16cc6747260940fe9ea0f9492ad8286069d0c6
- [ ] `pnpm lint`, `pnpm typecheck`, `pnpm test` — exit 0; `ci-ok` зелёный на head PR.
  - evidence: ci-check pass · https://github.com/IDSAD-XL/worfy/actions/runs/48247772913/job/148117834236 · ci - · 4b16cc6747260940fe9ea0f9492ad8286069d0c6

## Итог

Вкладка Tickets — новый файл `src/renderer/epic-overview/TicketsTab.tsx` и его стили `tickets-tab.css`. В
`EpicOverview.tsx` изменены только строки, которые ставят вкладку на место заглушки «Nothing here yet».

- **По волнам.** Порядок и волны — из модели Ticket-а 02 (`overview.waves`). У каждого Ticket-а номер, title,
  состояние, PR из строк `PR:` и первый абзац результата простыми словами, без ссылок и выделения (markdown — только
  в раскрытом тексте), обрезанный CSS до трёх строк, с датой. PR своего
  репозитория — ссылка на страницу PR на GitHub, открывается в браузере. Адрес берётся из `repoUrl` модели workflow.
  Без результата — «No result yet», Epic без Ticket-ов — «This Epic has no Tickets yet.».
- **Полный текст на месте.** Раскрытие читает один файл через `tickets.read` (`useTicketText`) и рисует его через
  `TicketBody` с `fileLink` обзора. Свёрнутый Ticket текста не держит. Раскрытый Ticket читается заново при каждом
  новом `epic.read`.
- **Строка агента** — та же, что на карточке: `useTicketAgentLine` и `SubagentStatusLine`, с теми же test id.
- **Ленивая загрузка.** Сначала рисуется `TICKETS_PAGE` = 20 Ticket-ов. Следующие 20 появляются как transition,
  когда конец списка ближе 600 px к видимой части панели (IntersectionObserver), или сразу, когда фокус клавиатуры
  доходит до одного из последних пяти нарисованных. Без IntersectionObserver рисуется весь список. Строка в `memo`, её
  callback-и стабильны, поэтому новая часть рисует только свои строки. Строки вдали от видимой части не раскладываются
  (`content-visibility: auto`).
- **Клавиатура:** каждый Ticket — кнопка с `aria-expanded`. Screen reader слышит «NN title, state». Стрелки, Home и
  End ходят по Ticket-ам; End ведёт к последнему Ticket-у Epic-а и сначала дорисовывает оставшиеся. Раскрытый текст —
  region, на него указывает `aria-controls`. Если файл не прочитался, раскрытый Ticket пишет «The Ticket file could not
  be read: …».
- `ticket-text.ts`: `useTicketText` принимает `version` любого вида. `TicketBody.tsx`: необязательный `fileLink`.

Проверки: `test/unit/epic-overview-tickets.test.tsx` (15 test-ов) и test-ы модулей, которые импортируют изменённые
файлы (14 файлов после rebase, 388 passed) — exit 0. `pnpm typecheck` и `pnpm lint` — exit 0. Mutant-ы — все красные: текст
грузится и у свёрнутых Ticket-ов; фокус не дорисовывает список; раскрытый Ticket не перечитывается при новом
`epic.read`. После ревью (раунд 2) добавлены test-ы: догрузка по фокусу внутри второй волны (волны из 30 и 180
Ticket-ов) и ошибка чтения раскрытого Ticket-а. Mutant-ы `onFocusAt(at)`, без `&& text.error === undefined` и End без
дорисовки — красные. e2e (`test/e2e/epic-overview.spec.ts`, Epic из 210 Ticket-ов, блок main thread и кадр окна ≤ 200 ms)
написан и проходит typecheck, но локально не запускался (решение владельца): его прогоняет CI.

Раунд 3 (красный e2e в CI: самый длинный кадр окна 264,6 ms и 324,8 ms при пределе 200 ms; блоков main thread не было).
Причина по коду: каждая новая часть рисовала заново все прежние строки, и у каждой был свой markdown результата. К концу
прокрутки это до 200 разборов markdown в одном кадре. Исправления: строка в `memo` со стабильными callback-ами,
результат простыми словами, часть 20 строк как transition, `content-visibility` для строк. Новые test-ы: результат в
строке без markdown; новая часть рисует только свои строки (mutant без `memo` — красный); `TICKETS_PAGE` ≤ 20. Уложится
ли кадр в 200 ms, решит e2e в CI.
