# 211 — Два e2e узкого заголовка Session то проходят, то нет после панели Project-а

Type: bug
Status: done 2026-12-05T02:53Z
PR: #2643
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
  - evidence: commit pass · worfy-polish/211: the result, the evidence and the Code story · - - · ba7e2cb22a96737516aa617c30f3eb71e4c31342
  - evidence: review pass · PR #2643 · - - · 90502a5fe30965131692350a7e5d180a028b7fe2
- [ ] Unit или component test, красный до правки, закрепляет причину (если она в коде).
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/session-view.test.tsx test/unit/project-panel.test.tsx` exit 0 (both new tests red before the code) · mac - · e1f84bfa17b52cb53af4a4575f608d31efb1491d
  - evidence: review pass · PR #2643 · - - · 90502a5fe30965131692350a7e5d180a028b7fe2
- [ ] Оба spec-а проходят на macOS и Windows в CI-run-е PR без retry.
  - evidence: review pass · PR #2643 · - - · 90502a5fe30965131692350a7e5d180a028b7fe2
- [ ] `pnpm lint`, `pnpm typecheck`, `pnpm test` — exit 0; `ci-ok` зелёный на head PR.
  - evidence: test-run pass · `pnpm lint` exit 0, `pnpm typecheck` exit 0, unit tests of the touched modules (11 files) exit 0; full pnpm test left to CI · mac - · e1f84bfa17b52cb53af4a4575f608d31efb1491d
  - evidence: ci-check pass · https://github.com/IDSAD-XL/worfy/actions/runs/47457709506/job/145480470343 · ci - · 90502a5fe30965131692350a7e5d180a028b7fe2

## Итог

У двух spec-ов две разные причины. Ни одна не про шрифт и не про ширину панели, запомненную настройками.

**`product-session.spec.ts:565` (macOS) — не flaky test, а красный на каждом run-е с macOS с PR #2615.** Кнопка
«← Orchestrator» стоит в заголовке любой Session, кроме Orchestrator-а, и Product Session тоже. В обычном заголовке
стрелка встаёт на место иконки и места не берёт. У Product Session иконки нет, вместо неё фиолетовая метка «Product
Session». Там стрелка — лишние 24 px и gap 10 px. Эти 34 px отдаёт доля принятых советов: она уступает место первой
(`flex: 0 1000 auto`, worfy-polish 137). Скрывается она только в заголовке уже 800 px. В окне 1160 px с открытым
sidebar заголовок около 895 px, и доле осталось 0 px. Видно на снимке `test-failed-1.png` run-а 47438407598 (PR #2625,
job `macos-e2e (1/3)`): за divider-ом пусто, стрелка слева от метки. По снимку все элементы заголовка, кроме доли, с
gap-ами и отступами занимают около 882 px. «Проходил в других run-ах» значит «не запускался на macOS»: в run-е 47437411749 (PR #2632) и в зелёном run-е
47424620042 (PR #2615) этот test был только на Windows, а там шрифт уже и места хватает. Значит, слова «Итога»
worfy-project-panel 03 о том, что стрелка 24 px чинит `:565`, на macOS не проверялись.

**`session-controls.spec.ts:357` (Windows) — гонка замера с раскладкой.** Project panel узнаёт ширину тела Session
через ResizeObserver и встаёт на место только на следующем render-е. Страница же раскладывается под новую ширину
окна раньше. `resizeWindow` ждал только ширину страницы, и строку под полем мерили в промежутке. Видно в app-trace
run-а 47444780666 (PR #2630, job `windows-e2e (2/8)`). В снимке DOM на замере `now` (800×520, sidebar открыт) ещё стоит
панель 320 px от шага 1000×700: разговору 200 px, строка 177 px. В снимке следующего замера, с блоком ширины native
lists, уже полоса 40 px: разговору 480 px, 105 px. На следующем run-е того же PR (47448308366) test прошёл: кадр успел.

Что сделано:
- В заголовке Product Session нет «← Orchestrator» (`SessionView.tsx`, `toOrchestrator`). Первой снова стоит метка,
  ширина заголовка — как до PR #2615. Назад к Orchestrator-у из Product Session ведут palette («Go to Orchestrator») и
  строка Orchestrator-а в Session switcher. Unit test `session-view.test.tsx` («a Product Session has no «← Orchestrator»») был
  красным до правки.
- Панель и полоса несут `data-room` — ширину тела, под которую они поставлены (`ProjectPanel.tsx`). `resizeWindow` в
  `session-controls.spec.ts` после ширины страницы ждёт, пока `data-room` совпадёт с шириной тела (`panelInPlace`).
  Это ожидание состояния приложения, а не часов. Допуски, размеры окон и timeout-ы те же. Unit test
  `project-panel.test.tsx` («the panel and the strip name the width of the body…») был красным до правки.
- Mutant-ы, все красные: `toOrchestrator = otherSession` (session-view), `toOrchestrator = !product` (project-panel,
  два test-а Orchestrator-а), без `data-room` у полосы и `data-room={room ?? 0}` у панели (project-panel).

Выбор там, где ticket молчит:
- Из трёх путей для `:565` выбран «без стрелки в Product Session». Два других ломают `product-session.spec.ts:1048`
  (worfy-polish 137): пока доля видна, название не теряет ни пикселя, а Session switcher не уже, чем был. Взять место у
  названия или не давать доле сжиматься до нуля — значит обрезать название при видимой доле. Цена: spec Epic-а
  worfy-project-panel (строка 193, «у любой другой Session — «← Orchestrator»») и `docs/features/sessions.md` говорили
  о любой Session. Страница поправлена, spec Epic-а — нет: решить владельцу.
- Для `:357` выбрано ожидание в spec-е, как разрешает пункт 2 «Что строить». Правка в коде одна: атрибут `data-room`.
  Раскладка, которая сразу верна на любой ширине (container query на теле с теми же 360 + 320 px, что в `place.ts`),
  повторила бы правило `place.ts` в CSS. Пользователь видит старую панель не дольше одного кадра.

Файлы вне «Где в коде»: `docs/features/sessions.md`, `docs/features/product-session.md` (стрелки в Product Session нет),
`test/unit/session-view.test.tsx`, `test/unit/project-panel.test.tsx`. Локально e2e не запускался (запрет брифа): оба
spec-а проверяет CI run этого PR.
