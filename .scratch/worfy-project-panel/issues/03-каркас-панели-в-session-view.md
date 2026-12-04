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
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/project-panel.test.tsx test/unit/session-back.test.tsx` exit 0 · mac - · dd8ccdccb27470e0d0d8ec9a3c7dbe535c03f022
- [ ] Component test: вкладка Session показывает Binding и Subagents, как прежний rail.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/project-panel.test.tsx` exit 0 · mac - · dd8ccdccb27470e0d0d8ec9a3c7dbe535c03f022
- [ ] Component test: ширина меняется от 320 до 640 px и после перезапуска та же; на окне 800 px — полоса 40 px,
      щелчок раскрывает панель поверх разговора, Esc закрывает; разговору не меньше 360 px.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/project-panel.test.tsx test/contract/app-settings.test.ts` exit 0 · mac - · dd8ccdccb27470e0d0d8ec9a3c7dbe535c03f022
- [ ] Component test: toast встаёт у правого края разговора, не поверх панели.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/project-panel.test.tsx` exit 0 · mac - · dd8ccdccb27470e0d0d8ec9a3c7dbe535c03f022
- [ ] Скрытая вкладка не рисуется (test).
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/project-panel.test.tsx` exit 0 · mac - · dd8ccdccb27470e0d0d8ec9a3c7dbe535c03f022
- [ ] `pnpm lint`, `pnpm typecheck`, `pnpm test` — exit 0; `ci-ok` зелёный на head PR.

## Итог

Красный test первым: `test/unit/project-panel.test.tsx` упал до кода (модулей `project-panel/` не было), потом 21 из
21 зелёные. Contract test настроек (`test/contract/app-settings.test.ts`) написан вместе с кодом `store.ts`, красным его
не видели — mutant-ы ниже это закрывают. Локально `pnpm lint` и `pnpm typecheck` — exit 0, test-ы 64 файлов затронутых
модулей — exit 0 (1523 test-а); весь `pnpm test` и gate fast не запускались — по брифу их гоняет CI.

- **Панель** — `src/renderer/project-panel/ProjectPanel.tsx`: стоит в `SessionView.tsx` на месте rail-а, когда Layout
  называет Node Orchestrator-ом (`savedNode.kind === 'orchestrator'`), не по view Orchestrator-а. Вкладки Work и Session
  (WAI-ARIA tabs: ← и →, Home, End), рисуется только открытая. Session — `SessionRail.tsx` без правок блоков; копия
  `SessionRail` внутри `SessionView.tsx` убрана, оба вида берут общий файл.
- **Work** — пустой каркас: разделы из `work-sections.ts` (`WORK_SECTIONS` пуст, туда встанут Needs you Ticket-а 07 и In
  work Ticket-а 05); раздел открывает детали через `openDetail`, на их месте — «← Work» с фокусом на нём.
- **Место** — `place.ts`: 400 px, край тянется от 320 до 640 px (kit `Divider`, новый флаг `growsLeft`: край слева, ←
  расширяет), разговору 360 px, иначе сужение до 320 и полоса 40 px. Полоса раскрывает панель поверх разговора, Esc
  закрывает и возвращает фокус на полосу. Ширину меряет ResizeObserver тела Session view, а не окно: sidebar и
  остальное в ряду учитываются сами. На окне 1280 px при sidebar-е 264 px панель целиком, на 800 px — полоса.
- **Настройки Machine** — `projectPanel: { width?, collapsed? }` в `app-settings.ts`, чтение, слияние и сравнение в
  `src/main/settings/store.ts`; ширина за пределами зажимается, неверный тип читается как «не выбрано».
- **Toast-ы и Getting started** — `toast/placement.ts`: store `rightInset` (сколько px у правого края занимает панель или
  полоса), `ToastRegion.tsx` и `GettingStartedPanel.tsx` встают левее на это число.
- **«← Orchestrator»** — `ToOrchestrator.tsx` в заголовке любой другой Session (`SessionView.tsx` и read-only
  `ExternalSessionPanel.tsx`), путь — `openOrchestrator`, как «Go to Orchestrator» палитры.
- Feature page `docs/features/sessions.md` (английская): абзац «Project panel», строка таблицы файлов, rail Subagent-ов
  — вкладка Session у Orchestrator-а. Перевод в `docs/features/ru/` не правился (ADR-0088), полная страница — Ticket 12.

Mutant-ы, все красные: полоса не складывается (`place.ts`, 4 test-а), край растёт вправо (`Divider.tsx`, 3), панель по
view вместо Layout (`SessionView.tsx`, 1), toast без сдвига (`ToastRegion.tsx`, 1), ширина в патче теряет сложенность
(`store.ts`, 3 contract test-а), обе вкладки рисуются (`ProjectPanel.tsx`, 2), Esc не закрывает (`ProjectPanel.tsx`, 1).

Решено по ходу, где Ticket и spec молчат:

- Открыта сначала вкладка Work; выбор вкладки живёт, пока смонтирована панель, на Machine не хранится.
- «Сложенность» на Machine — это «Collapse the Project panel» (шеврон справа от вкладок): сложить по выбору; щелчок по
  полосе в окне, где места хватает, раскладывает панель обратно (`collapsed: false`), в узком — раскрывает поверх.
- Пока Layout не прочитан, у Orchestrator-а стоит прежний rail, а не пустое место: spec запрещает мгновение панели у
  другой Session, а не rail у Orchestrator-а.
- Кнопка «← Orchestrator» читается screen reader-ом как «Go to Orchestrator»: имя команды палитры, а «Back to …»
  остаётся у стрелки Subagent-а к родителю (`test/unit/session-back.test.tsx`). У окна Subagent-а «← Orchestrator» нет:
  у него своя стрелка к родителю.
- Поверх разговора toast-ы остаются левее полосы (40 px), а не левее раскрытой панели: она временная, до Esc.
- Вне `## Где в коде` правлены: `src/main/settings/store.ts` (без него настройка не сохраняется; ADR-0119 п. 5 его
  называет), `src/renderer/theme/kit/Divider.tsx` (флаг `growsLeft`), `src/renderer/session/ExternalSessionPanel.tsx`
  («← Orchestrator» у read-only Session), `src/renderer/session/session.css` (`position: relative` у тела) и test-ы
  `test/contract/app-settings.test.ts`, `test/unit/session-back.test.tsx`.
