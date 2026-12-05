# 03: Каркас панели Project-а в Session view Orchestrator-а — вкладки, ширина, узкое окно, «← Orchestrator»

Type: task
Status: done 2026-12-04T22:34Z
PR: #2615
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
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/project-panel.test.tsx test/unit/session-back.test.tsx test/contract/app-settings.test.ts` exit 0 · mac - · 5c081e13813a5c53235bf636775b81541031ae58
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/project-panel.test.tsx test/unit/session-view.test.tsx test/unit/session-back.test.tsx` exit 0 · mac - · e2623dbdf9e907dc359151924fdc83461f5c758f
  - evidence: review pass · PR #2615 · - - · aa6f750a9cf4815e6db0c39419db0d926a3ad6cc
- [ ] Component test: вкладка Session показывает Binding и Subagents, как прежний rail.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/project-panel.test.tsx` exit 0 · mac - · dd8ccdccb27470e0d0d8ec9a3c7dbe535c03f022
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/project-panel.test.tsx test/unit/session-back.test.tsx test/contract/app-settings.test.ts` exit 0 · mac - · 5c081e13813a5c53235bf636775b81541031ae58
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/project-panel.test.tsx` exit 0 · mac - · e2623dbdf9e907dc359151924fdc83461f5c758f
  - evidence: review pass · PR #2615 · - - · aa6f750a9cf4815e6db0c39419db0d926a3ad6cc
- [ ] Component test: ширина меняется от 320 до 640 px и после перезапуска та же; на окне 800 px — полоса 40 px,
      щелчок раскрывает панель поверх разговора, Esc закрывает; разговору не меньше 360 px.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/project-panel.test.tsx test/contract/app-settings.test.ts` exit 0 · mac - · dd8ccdccb27470e0d0d8ec9a3c7dbe535c03f022
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/project-panel.test.tsx test/unit/session-back.test.tsx test/contract/app-settings.test.ts` exit 0 · mac - · 5c081e13813a5c53235bf636775b81541031ae58
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/project-panel.test.tsx test/unit/session-view.test.tsx test/unit/focus-mode.test.tsx test/contract/app-settings.test.ts` exit 0 · mac - · 01f53a3fe0de3e51fab96eecc1bf95a2fd35d5a1
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/project-panel.test.tsx test/unit/session-view.test.tsx test/unit/session-back.test.tsx test/contract/app-settings.test.ts test/unit/toast-placement.test.ts test/unit/getting-started-panel.test.tsx` exit 0 · mac - · 2121e187497a6be7b202f9d2120728a955151946
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/project-panel.test.tsx test/unit/session-view.test.tsx test/unit/session-back.test.tsx test/contract/app-settings.test.ts test/unit/toast-placement.test.ts test/unit/getting-started-panel.test.tsx` exit 0 · mac - · 2d0a2bb8122cfdb431b9efb648a6ae8f87b1cc34
  - evidence: review pass · PR #2615 · - - · aa6f750a9cf4815e6db0c39419db0d926a3ad6cc
- [ ] Component test: toast встаёт у правого края разговора, не поверх панели.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/project-panel.test.tsx` exit 0 · mac - · dd8ccdccb27470e0d0d8ec9a3c7dbe535c03f022
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/project-panel.test.tsx test/unit/session-back.test.tsx test/contract/app-settings.test.ts` exit 0 · mac - · 5c081e13813a5c53235bf636775b81541031ae58
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/project-panel.test.tsx test/unit/toast-placement.test.ts test/unit/toasts-view.test.tsx test/unit/getting-started-panel.test.tsx` exit 0 · mac - · 01f53a3fe0de3e51fab96eecc1bf95a2fd35d5a1
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/project-panel.test.tsx test/unit/session-view.test.tsx test/unit/session-back.test.tsx test/contract/app-settings.test.ts test/unit/toast-placement.test.ts test/unit/getting-started-panel.test.tsx` exit 0 · mac - · 2121e187497a6be7b202f9d2120728a955151946
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/project-panel.test.tsx test/unit/session-view.test.tsx test/unit/session-back.test.tsx test/contract/app-settings.test.ts test/unit/toast-placement.test.ts test/unit/getting-started-panel.test.tsx` exit 0 · mac - · 2d0a2bb8122cfdb431b9efb648a6ae8f87b1cc34
  - evidence: review pass · PR #2615 · - - · aa6f750a9cf4815e6db0c39419db0d926a3ad6cc
- [ ] Скрытая вкладка не рисуется (test).
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/project-panel.test.tsx` exit 0 · mac - · dd8ccdccb27470e0d0d8ec9a3c7dbe535c03f022
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/project-panel.test.tsx test/unit/session-back.test.tsx test/contract/app-settings.test.ts` exit 0 · mac - · 5c081e13813a5c53235bf636775b81541031ae58
  - evidence: review pass · PR #2615 · - - · aa6f750a9cf4815e6db0c39419db0d926a3ad6cc
- [ ] `pnpm lint`, `pnpm typecheck`, `pnpm test` — exit 0; `ci-ok` зелёный на head PR.
  - evidence: ci-check pass · https://github.com/IDSAD-XL/worfy/actions/runs/47424620042/job/145371425767 · ci - · aa6f750a9cf4815e6db0c39419db0d926a3ad6cc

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
- **Toast-ы и Getting started** — `toast/placement.ts`: store `rightInset` (сколько px у правого края занимает панель,
  полоса или полоса с панелью, раскрытой поверх разговора), `ToastRegion.tsx` и `GettingStartedPanel.tsx` встают левее
  на это число. Только пока показан Session view: на других видах он смонтирован, но скрыт, и `rightInset` — 0.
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
- Вне `## Где в коде` правлены: `src/main/settings/store.ts` (без него настройка не сохраняется; ADR-0119 п. 5 его
  называет), `src/renderer/theme/kit/Divider.tsx` (флаг `growsLeft`), `src/renderer/session/ExternalSessionPanel.tsx`
  («← Orchestrator» у read-only Session), `src/renderer/session/session.css` (`position: relative` у тела) и test-ы
  `test/contract/app-settings.test.ts`, `test/unit/session-back.test.tsx`.

Ревью r1 (REJECTED) исправлено, test-ы и mutant-ы — в `test/unit/project-panel.test.tsx` (27 test-ов):

- Сдвиг toast-ов держался на всех видах: Session view при другом виде не размонтируется, а прячется
  (`shell/AppShell.tsx`). Теперь `rightInset` — 0, пока вид не `session` (`useNavigation`), и возвращается при показе.
  Mutant «сдвиг без вида» красный (2 test-а).
- Toast-ы лежали поверх панели, раскрытой поверх разговора: сдвиг теперь — её ширина плюс 40 px полосы. Mutant красный.
- Getting started рядом с панелью проверен самим компонентом: `GettingStartedPanel sessionView` — `style.right` левее
  панели, полосы и у края окна на другом виде. Mutant «без сдвига» красный.
- Низкие: Esc, который уже взял control внутри панели, её не закрывает; Esc, закрывший панель, не доходит до window;
  панель, раскрытая поверх и вставшая рядом в широком окне, в узком снова закрыта; пока Layout не прочитан, у
  Orchestrator-а rail без «← Orchestrator», у другой Session кнопка по её view. На каждое — красный mutant.
- `docs/features/notifications.md` — toast-ы в Session view Orchestrator-а стоят у края разговора; `sessions.md` — то же
  о раскрытой панели и других видах.

Ревью r2 (REJECTED) исправлено, test-ов в `test/unit/project-panel.test.tsx` — 30:

- Сдвиг на раскрытую поверх разговора панель уводил toast за левый край узкого окна (окно 800 px: x = −16, панель 640
  px: x = −112). Теперь сдвиг не больше ширины окна минус toast (360 px, `TOAST_WIDTH`) и два отступа по 16 px
  (`fittingInset` в `toast/placement.ts`): на 800 px — 408 px, toast в 16 px от левого края и перекрывает раскрытую
  панель. Test-ы на окне 800 px с панелью 400 и сохранённой 640 px; mutant «без предела» красный (2 test-а).
- Низкая: в focus mode вид остаётся `session`, а его слой закрывает панель — сдвиг теперь 0, пока focus mode включён.
  Mutant красный.
- Ширина toast-а в `placement.ts` — копия числа из `toast.css`, не общий источник: CSS этот модуль не читает.

Красный CI (run 47409908639, windows-e2e, 12 test-ов) исправлен:

- Код. «← Orchestrator» занимал в заголовке около 120 px: у Codex Session на окне 1280 px имя модели сжималось до 0
  (`codex-session.spec.ts:164`), у Product Session пропадала доля советов и Interrupt выходил за край заголовка
  (`product-session.spec.ts:565`, `:1048`). Теперь кнопка — одна стрелка шириной 24 px на месте иконки Session, слово
  «Orchestrator» видно только в заголовке от 1400 px (container query `w-session-bar` в `session.css`). Имя кнопки и
  tooltip те же. Выбор мой: Ticket не говорит, что уступает место в узком заголовке.
- Код. Вкладка панели держится по Project-у до перезагрузки окна (`project-panel/tab.ts`): после окна Subagent-а
  панель снова на Session, а не на Work. Без этого `session-back.spec.ts:117` после возврата не находил строки
  Subagent-ов. Выбор мой; spec говорит о возврате из Code story и Run на прежнее место.
- Spec-и, где Ticket намеренно поменял проверяемое:
  - `subagent-tree.spec.ts:120`, `session-back.spec.ts:117` — rail Orchestrator-а теперь вкладка Session (Q43), а
    скрытая вкладка не рисуется. Spec-и открывают вкладку Session.
  - `getting-started.spec.ts:184` — Getting started в Session view Orchestrator-а стоит у края разговора, левее панели
    (пункт 5 «Что строить»). Spec меряет правый край от левого края панели или полосы.
  - `session-controls.spec.ts:347`, `:448`, `:589`, `auto-approve.spec.ts:67`, `context-meter.spec.ts:131`,
    `layers-popover.spec.ts:399` — меряют строку ввода Orchestrator-а в окнах, подобранных под rail 300 px. Панель
    400 px сузила разговор на 100 px: на окне 1280 px Send ушёл под pickers. Spec-и складывают панель в полосу 40 px
    (`projectPanel.collapsed` в `app-settings.json`). Полоса даёт разговору столько же места, сколько rail давал в
    окне на 260 px шире. Поэтому пороги сдвинуты на 260 px: 1240 → 980, окна 1100…1920 → 840…1660. Test подписей
    (`:448`) открывает панель на 640 px, чтобы разговору осталось 360 px — меньше теперь не бывает. Окна 900 и 800 px
    заменены на 1000 и 960 px.
- Mutant-ы в `project-panel.test.tsx`: иконка рядом с кнопкой — красный (1 test), вкладка без памяти (local state) —
  красный (1 test).

Ревью r4 (REJECTED) исправлено — ширина панели по умолчанию 336 px, а не 400:

- С панелью 400 px на окне 1280 × 800, в котором worfy открывается, у разговора Orchestrator-а оставалось 616 px, и
  Send уходил под pickers. Это нарушало правило владельца от 2026-11-05: Send на строке pickers при окне 1280 × 800 с
  sidebar-ом. Решение Orchestrator-а (владелец может отменить): по умолчанию 336 px, в пределах 320–640. Тогда у
  разговора 680 px, а строке ввода нужно 672 px.
- `PROJECT_PANEL_WIDTH_DEFAULT` = 336 (`src/shared/settings/app-settings.ts`). Файл настроек без ширины берёт новое
  значение по умолчанию, а сохранённая ширина (например, 400) остаётся как есть: отдельной миграции не нужно, `projectPanelOf`
  читает поле, а при его отсутствии берёт значение по умолчанию. Test-ы: contract `app-settings.test.ts` (файл без панели,
  только сложенность, ширина 400) и `project-panel.test.tsx` (336 на окне 1280 px, разговору 680 px, сохранённые 400
  px). Mutant-ы: значение по умолчанию снова 400 — красный (14 test-ов); сохранённая ширина пропускается — красный
  (6 test-ов).
- ADR-0119, пункт 5: Amendment 2026-12-04 (400 → 336 и причина). Строка spec.md о 400 px не менялась, как и «Что
  строить» этого Ticket-а: изменение названо здесь.
- E2e-spec-и строки ввода (`session-controls.spec.ts`, `context-meter.spec.ts`, `auto-approve.spec.ts`,
  `layers-popover.spec.ts`) снова идут с панелью по умолчанию, не сложенной, в окне 1280 × 800. Порог «Send на строке
  pickers» в `session-controls.spec.ts:357` теперь 1280 px: панель на 36 px шире rail-а, значит 1236 + 36 = 1272.
  Полоса осталась только в test-е хода и очереди (`:606`): он сравнивает строку ввода в покое и во время хода, а не
  окно запуска. Панель 640 px осталась только в test-е подписей (`:461`).
- `docs/features/sessions.md`: 336 вместо 400.

Второй красный CI (run 47418843769, только windows-e2e) исправлен — ширина по умолчанию 320 px, а не 336:

- `auto-approve.spec.ts:67` (строка 86: Send на 32 px ниже строки pickers) и `layers-popover.spec.ts:399` (строка
  415: 89 при пределе 68, строка ввода выше на одну строку). Оба spec-а не меняют размер окна, а окно, в котором
  worfy открывается, — 1280 px снаружи: на Windows внутри 1264 px, рамка берёт 16 px (`test/e2e/helpers.ts:603`).
  Разговор: 1264 − 264 − 336 = 664 px. Строке ввода нужно 672 px (macOS), на Windows Send держался при 676 px (шаг
  1240 px рядом с rail-ом на main). `session-controls.spec.ts` прошёл, потому что сам ставит внутреннюю ширину 1280.
- Ширина по умолчанию 320 px, самая узкая. Разговор в окне запуска: macOS 1280 − 264 − 320 = 696 px, Windows
  1264 − 264 − 320 = 680 px. 680 px на Windows уже проверено: при 336 px и внутренней ширине 1280 строка pickers
  держалась в `session-controls`. В `layers-popover` при 600 px (панель 400) было две лишние строки, при 664 px — одна.
  Значит, строка подсказки с Interrupt и чипом очереди помещается уже при 664 px, и при 680 px лишних строк нет.
- Порог «Send на строке pickers» в `session-controls.spec.ts` — 1260 px. Разговор там 676 px, на 20 px позже
  worfy-retry 12 (1236 px рядом с rail-ом 300 px): уже 320 px панель быть не может.
- ADR-0119 Amendment 2026-12-04, `app-settings.ts`, `docs/features/sessions.md` и unit test-ы переведены на 320.
  Mutant-ы: значение по умолчанию снова 336 — красный (14 test-ов); сохранённая ширина пропускается — красный (7).
