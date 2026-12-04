# 03: Каркас панели Project-а в Session view Orchestrator-а — вкладки, ширина, узкое окно, «← Orchestrator»

Type: task
Status: claimed 2026-12-04T18:56Z
Branch: worfy-project-panel/03
Blocked by: —
Source: [spec.md](../spec.md), «Ticket-ы», 03; «Решение», 2 и 5; «Решено советником» («Место», «Старт» — «←
Orchestrator»); «Решения по реализации» («Модули» → окно, «Вкладка Session», «Где живёт состояние», «Скорость»);
«Решения по test-ам», Seam 3; решения владельца Q43; истории 5, 9, 10, 39, 40; «Риски» («Рядом идут
`worfy-schedules`…»); «Волны», Wave 1

Кто: агент. Глубина ревью — `medium`.

До старта: Ticket брать, когда открытые PR, которые правят Session view (`worfy-schedules` 05, 06, 08, 09, 11, 12 и
правки Session view из `worfy-polish`), влиты — spec, «Риски».

## Что происходит

- Справа от разговора Session стоит rail: `src/renderer/session/SessionRail.tsx`, блоки
  `src/renderer/session/rail/` (Binding, Subagents, Vendor).
- Ширина sidebar-а хранится на Machine (`src/renderer/shell/sidebar-width.ts`) — образец для ширины панели.
- Toast-ы и Getting started встают у правого края окна (`src/renderer/toast/placement.ts`,
  `src/renderer/getting-started/GettingStartedPanel.tsx`).
- Образец панели с component test-ами — панель Product Session (`src/renderer/session/ProductSessionPanel.tsx`,
  `test/unit/product-session-panel.test.tsx`).

## Что строить

1. В Session view Orchestrator-а (и только в нём, Q43) на месте rail-а — панель Project-а с вкладками Work и Session
   (вкладку Context добавит Ticket 06). Панель появляется по Layout (Node — Orchestrator), чтобы на мгновение не встать
   у другой Session.
2. Вкладка Session — нынешний rail без правок: Binding и Subagents.
3. Вкладка Work — пустой каркас под разделы Needs you и In work (их строят Ticket-ы 05 и 07); детали открываются на
   месте разделов, назад — «← Work».
4. Ширина 400 px, меняется перетаскиванием левого края от 320 до 640 px, хранится на Machine. Разговору остаётся не
   меньше 360 px: не хватает — панель сужается до 320 px, потом складывается в полосу 40 px с числом просьб (число —
   из Ticket-а 07, до него полоса без числа); щелчок раскрывает её поверх разговора до Esc. На окне 1280 px панель
   стоит целиком, на 800 px — полосой.
5. Toast-ы и Getting started встают у правого края разговора, а не поверх панели.
6. У любой другой Session в заголовке — «← Orchestrator».
7. Скрытая вкладка не рисуется. Вкладки, разделы и полоса проходятся клавиатурой и читаются screen reader-ом.

## Где в коде

- `src/renderer/session/SessionView.tsx`, `src/renderer/session/SessionRail.tsx`, `src/renderer/session/rail/index.ts`
- `src/renderer/project-panel/` (новая папка; `ProjectPanel.tsx` — имя-предложение)
- `src/renderer/shell/sidebar-width.ts` — образец хранения ширины на Machine
- `src/shared/settings/app-settings.ts` — настройки Machine (ширина и сложенность панели)
- `src/renderer/toast/placement.ts`, `src/renderer/getting-started/GettingStartedPanel.tsx`
- `test/unit/project-panel.test.tsx` (новый), `test/unit/session-view.test.tsx`

## Готово, когда

- [ ] Component test: у Orchestrator-а панель с вкладками Work и Session; у другой Session панели нет, в заголовке —
      «← Orchestrator».
- [ ] Component test: вкладка Session показывает Binding и Subagents, как прежний rail.
- [ ] Component test: ширина меняется от 320 до 640 px и после перезапуска та же; на окне 800 px — полоса 40 px,
      щелчок раскрывает панель поверх разговора, Esc закрывает; разговору не меньше 360 px.
- [ ] Component test: toast встаёт у правого края разговора, не поверх панели.
- [ ] Скрытая вкладка не рисуется (test).
- [ ] `pnpm lint`, `pnpm typecheck`, `pnpm test` — exit 0; `ci-ok` зелёный на head PR.
