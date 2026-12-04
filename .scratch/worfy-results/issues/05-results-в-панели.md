# 05: Results в панели — плитки Evidence, рисованные плитки, детали, картинка в In work

Type: task
Status: blocked 2026-12-04T16:55Z
Blocked reason: ждёт `worfy-project-panel` 03, 05 и 07 (каркас панели, In work, Needs you)
Waits: agent
Blocked by: 03 — плюс вне Epic-а worfy-project-panel 03, 05, 07 (epic-status их не проверяет: Orchestrator снимает блок, когда все три влиты)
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
- [ ] Component test: плитка с картинкой и рисованная; клип со знаком ▶; Project без Code stories и Evidence — Results
      только с тем, что есть.
- [ ] Component test: открытие каждого вида — Card в деталях, скриншот поверх окна, Code story в её виде, прототип в
      программе по умолчанию.
- [ ] Component test: картинка результата в строке In work.
- [ ] Component test: окно Linked machine — «Preview on the other Machine» вместо картинок.
- [ ] `pnpm lint`, `pnpm typecheck`, `pnpm test` — exit 0; `ci-ok` зелёный на head PR.
