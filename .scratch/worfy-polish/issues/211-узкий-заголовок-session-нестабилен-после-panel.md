# 211 — Два e2e узкого заголовка Session то проходят, то нет после панели Project-а

Type: bug
Status: claimed 2026-12-05T00:40Z
Branch: worfy-polish/211
Blocked by: None — can start immediately
Source: красные CI run-ы PR #2625 и #2630 в ночь 2026-12-04 → 05; правило владельца 2026-12-02 (Q3) о flaky test-ах,
записанных в открытый Ticket

Кто: агент. Глубина review — `medium`.

## Что происходит

С тех пор как в main вошла панель Project-а в Session view Orchestrator-а (worfy-project-panel 03, PR #2615, commit
c76086f8f), два e2e узкого заголовка и строки под полем ввода падают не на каждом run-е. Оба упали и на retry, в одном
run-е; в run-ах PR #2629, #2631, #2632 и #2633 на том же main они прошли. Ни один из двух PR не трогает ни эти spec-и,
ни код, который они проверяют.

- `test/e2e/product-session.spec.ts:565` «a narrow chat column keeps the heading on one line and every chip inside
  it; a chip rings its message and the card quotes it» — macOS, run 47438407598 (PR #2625, job `macos-e2e (1/3)`):
  chip `product-session-accepted` в заголовке Session остаётся `hidden` 15 s.
- `test/e2e/session-controls.spec.ts:357` «on the default model the pickers do not make the bar under the input
  field taller than the native lists did, and Send stays on their line» — Windows, run 47444780666 (PR #2630, job
  `windows-e2e (2/8)`): в окне 800×520 с открытым sidebar строка под полем выше допуска
  (`session-controls.spec.ts:430`).

«Итог» worfy-project-panel 03 уже называл `product-session.spec.ts:565` и `:1048`: кнопка «← Orchestrator» занимала
место в узком заголовке, её сузили до стрелки 24 px (container query `w-session-bar` в `session.css`). Ширина
заголовка и строки под полем теперь зависит от того, открыта ли панель и какой она ширины, — видимо, по-разному от
run-а к run-у.

## Что строить

1. Найти, от чего зависит результат: ширина панели, запомненная настройками, порядок открытия панели и замера, загрузка
   шрифта, container query на границе. Записать причину в «Итог» с run-ом, где она видна.
2. Сделать так, чтобы в размерах этих spec-ов заголовок и строка под полем укладывались детерминированно (код), или,
   если spec меряет раньше, чем раскладка устоялась, — чтобы spec ждал устоявшегося состояния. Проверка spec-а не
   ослабляется: допуски и размеры окна те же.
3. Ни timeout-ы, ни число retry не растут.

## Где в коде

- `test/e2e/product-session.spec.ts` — test на строке 565
- `test/e2e/session-controls.spec.ts` — test на строке 357, проверка на строке 430
- `src/renderer/session/session.css` — container query `w-session-bar`, заголовок Session
- `src/renderer/session/SessionView.tsx`, `src/renderer/session/SessionRail.tsx` — заголовок и строка под полем
- `src/renderer/project-panel/ProjectPanel.tsx`, `src/renderer/project-panel/place.ts`,
  `src/renderer/project-panel/project-panel.css` — ширина и место панели
- `src/renderer/project-panel/ToOrchestrator.tsx` — кнопка «← Orchestrator»

## Готово, когда

- [ ] «Итог» называет причину и run, где она видна.
- [ ] Unit или component test, красный до правки, закрепляет причину (если она в коде).
- [ ] Оба spec-а проходят на macOS и Windows в CI-run-е PR без retry.
- [ ] `pnpm lint`, `pnpm typecheck`, `pnpm test` — exit 0; `ci-ok` зелёный на head PR.
