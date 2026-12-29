# 221 — Hover: у блоков отступ и радиус, у текстовых ссылок подчёркивание

Type: task
Status: done 2026-12-06T15:47Z
PR: #2736
Branch: worfy-polish/221
Blocked by: —
Source: владелец 2026-12-06, Work panel screenshots

Кто: агент. Глубина review — `low`.

## Что происходит

- Общее правило hover для всего, на что можно нажать, — `src/renderer/theme/tokens.css:373-388`: под указателем
  кнопка, ссылка, `[role='tab']`, `[role='menuitem']` получают `box-shadow: var(--hover-shadow)` — вуаль
  `inset 0 0 0 100vmax var(--hover-veil)` (`tokens.css:204-206`, тёмная тема — `:313`). Вуаль занимает весь блок
  элемента. Если у элемента `padding: 0` и нет `border-radius`, hover — голый прямоугольник с острыми углами впритык к
  тексту или выходящий за видимую часть.
- Так выглядят на снимках владельца:
  - плитки Results и их подпись: `.w-results__tile` (`src/renderer/project-panel/project-panel.css:635-646`,
    `padding: 0`, без радиуса; кнопка — `src/renderer/project-panel/Results.tsx:40`) — вуаль ложится прямоугольником
    на рамку и подпись (`.w-results__caption`, `:731`); плитка «Preview on the other Machine»
    (`src/renderer/project-panel/ResultPicture.tsx:48-52`, `.w-results__elsewhere`, `project-panel.css:697-710`);
  - вкладки панели Work / Context / Session: `.w-project-panel__tabs [role='tab']` (`project-panel.css:71-81`, высота
    30 px, без радиуса; кнопки — `src/renderer/project-panel/ProjectPanel.tsx:207-223`);
  - «View all» и «N Code stories since yesterday →»: `.w-results__all`, `.w-results__stories`
    (`project-panel.css:604-623`, `padding: 0`; `Results.tsx:73-75`, `:86-89`);
  - «Open Ticket», «Open in the Orchestrator», «Open Session»: `.w-in-work__action` (`project-panel.css:325-335`,
    `padding: 0`; `src/renderer/project-panel/InWork.tsx:85-96`); «Open Ticket» и действия Needs you —
    `.w-needs-you__action` (`project-panel.css:545-551`; `src/renderer/project-panel/NeedsYou.tsx:191-193`);
  - «← Work»: `.w-project-panel__back` (`project-panel.css:204-212`; `ProjectPanel.tsx:327`);
  - пункты меню без своего класса (меню «+» панели и другие) — Ticket 222.
- Образец, как надо, — строки In work: `.w-in-work__row` (`project-panel.css:272-290`): `padding: 6px 8px`,
  `border-radius: var(--radius-button)` (6 px, `tokens.css:25`), hover — та же вуаль внутри скруглённого блока.
- Кнопок-ссылок с `padding: 0` и `background: none` в CSS renderer-а много (`background: none` — в 18 файлах:
  `session/quote-comments.css`, `work-track/work-track.css`, `session/session.css`, `results/library.css`,
  `flight-recorder/flight-recorder.css` и другие); у каждой hover — тот же прямоугольник.

## Что строить

1. Один общий стиль hover для блочных элементов: класс (например `w-hover-block`) или правило в `tokens.css` с отступом
   и радиусом строк In work (`padding` 6px 8px или отрицательный `margin` той же величины, где раскладка не должна
   сдвинуться; `border-radius: var(--radius-button)`). Плитки Results, вкладки панели, «Preview on the other Machine» —
   на нём.
2. Текстовые ссылки («Open Ticket», «Open in the Orchestrator», «Open Session», «View all», «← Work»,
   «N Code stories since yesterday →» и такие же в других видах) — один класс ссылки (например `w-link`): на hover
   подчёркивание, без вуали и без фона; фокус клавиатуры — прежнее кольцо `--accent`.
3. Найти все такие места: `:hover`-правила с фоном или вуалью без `border-radius` и кнопки с `padding: 0` и
   `background: none` в `src/renderer/**/*.css`. Список — в «Итог», по строке на место: `file:line`, что было, на что
   переведено.
4. Дешёвая проверка, если укладывается в unit-test: test читает CSS renderer-а и перечисляет правила `:hover` с
   `background` или `box-shadow` без `border-radius` у того же селектора; известные исключения — списком в test-е с
   причиной.

## Где в коде

- `src/renderer/theme/tokens.css` — общий стиль блока и ссылки рядом с правилами controls (`:343-388`)
- `src/renderer/theme/primitives.css` — если класс ссылки живёт там, рядом с `.w-row`
- `src/renderer/project-panel/project-panel.css` — вкладки, «← Work», In work, Needs you, Results
- `src/renderer/project-panel/ProjectPanel.tsx`, `Results.tsx`, `ResultPicture.tsx`, `InWork.tsx`, `NeedsYou.tsx` —
  классы элементов
- Остальные места из поиска пункта 3 (`src/renderer/**/*.css` и их компоненты) — по списку в «Итог»
- `test/unit/` — новый test CSS-правил hover (пункт 4), если он дешёв
- `test/e2e/controls.spec.ts` — проверяет общие правила controls; дополнить случаем ссылки (подчёркивание, нет вуали) и
  блока (радиус)

## Готово, когда

- [ ] Общий стиль блока и класс ссылки заведены; плитки Results, вкладки, «Preview on the other Machine», «View all»,
      «N Code stories since yesterday →», «Open Ticket», «Open in the Orchestrator», «← Work» на них.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/hover-shape.test.ts test/unit/project-panel-results.test.tsx test/unit/project-panel-in-work.test.tsx test/unit/project-panel-needs-you.test.tsx` exit 0 · mac - · c89816c6c12ec6f3a3a2768ded9b08c5f5236e95
  - evidence: review pass · PR #2736 · - - · 8909bcad3c59dac9b6e3b08c2aefb029a932f36d
- [ ] Список исправленных мест с `file:line` — в «Итог».
  - evidence: commit pass · worfy-polish/221: hover of a block is a rounded box with room, a text link underlines · - - · c89816c6c12ec6f3a3a2768ded9b08c5f5236e95
  - evidence: review pass · PR #2736 · - - · 8909bcad3c59dac9b6e3b08c2aefb029a932f36d
- [ ] Test правил hover (пункт 4) или в «Итог» — почему он не дешёв; e2e `controls.spec.ts` проверяет ссылку и блок.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/hover-shape.test.ts` exit 0 · mac - · c89816c6c12ec6f3a3a2768ded9b08c5f5236e95
  - evidence: review pass · PR #2736 · - - · 8909bcad3c59dac9b6e3b08c2aefb029a932f36d
- [ ] Снимки до и после в тёмной теме — снимки агента из test-а (Playwright, `colorScheme: 'dark'`), не живого
      приложения: панель Work с hover на плитке, вкладке и ссылке; в `.scratch/worfy-polish/evidence/221-*.png`.
  - evidence: screenshot pass · `../evidence/221-before-dark.png` · mac dev · c89816c6c12ec6f3a3a2768ded9b08c5f5236e95 · scrub: 2026-12-06
  - evidence: screenshot pass · `../evidence/221-after-dark.png` · mac dev · c89816c6c12ec6f3a3a2768ded9b08c5f5236e95 · scrub: 2026-12-06
  - evidence: screenshot pass · `../evidence/221-before-light.png` · mac dev · c89816c6c12ec6f3a3a2768ded9b08c5f5236e95 · scrub: 2026-12-06
  - evidence: screenshot pass · `../evidence/221-after-light.png` · mac dev · c89816c6c12ec6f3a3a2768ded9b08c5f5236e95 · scrub: 2026-12-06
  - evidence: review pass · PR #2736 · - - · 8909bcad3c59dac9b6e3b08c2aefb029a932f36d
- [ ] `pnpm lint`, `pnpm typecheck`, `pnpm test` — exit 0; `ci-ok` зелёный на head PR.
  - evidence: ci-check pass · https://github.com/IDSAD-XL/worfy/actions/runs/47667295345/job/146142776272 · ci - · 8909bcad3c59dac9b6e3b08c2aefb029a932f36d
- [x] (вручную) Сделай: на Mac Stable после обновления до main наведи указатель на плитку Results, вкладку панели,
      «View all» и «Open Ticket» в тёмной теме → Должно быть: у плитки и вкладки hover со скруглёнными углами и
      отступом, у ссылок — подчёркивание без прямоугольника.
  - needs: mac stable
  - evidence: owner-check pass · 2026-12-29: accepted by use, not checked: the owner accepted the list of features in daily use · mac stable · adb9a18a1bc883b8febb5b508c30ee7f415abbf8

## Решения владельца

2026-12-06, по снимкам Work panel: блоки на hover — отступ и радиус, как строки In work; текстовые ссылки —
подчёркивание, без прямоугольника фона.

## Итог

Два общих стиля hover заведены в `src/renderer/theme/tokens.css` рядом с правилами controls:

- `.w-hover-block` (`tokens.css:429`) — `padding: 6px 8px` и `border-radius: var(--radius-button)`, как у строк In work;
  модификатор `.w-hover-block--flush` (`tokens.css:433`) возвращает отступ отрицательным `margin`, где раскладка не
  должна сдвинуться. Вуаль даёт прежнее общее правило controls.
- `.w-link` (`tokens.css:436`, hover и фокус — `:445`) — сброс кнопки в текст (padding 0, без рамки и фона, цвет
  `--accent`), на hover и на фокусе клавиатуры — подчёркивание и `box-shadow: none`; кольцо фокуса — общее, своё не
  задано. Цвет и размер компонент задаёт сам.

Выбор там, где тикет молчит:

- Вкладки панели — `.w-hover-block` для радиуса, но свой отступ (`0 7px`, высота 30 px) оставлен: правило вкладки
  специфичнее класса. Линия под выбранной вкладкой перенесена из `border-bottom` в `::after`
  (`project-panel.css:88`): с радиусом граница загибалась бы на концах.
- Плитки Results и Library — блоки с `--flush` и `width: calc(100% + 16px)`, а `gap` сетки — `12px 16px`
  (`project-panel.css:713`, `library.css:123`): рамки стоят на прежнем месте, вровень с заголовком «Results» и с «View
  all», а hover соседних плиток смыкаются в промежутке, как строки In work (раунд 2, по замечанию ревью). Вкладка
  держит снизу 2 px отступа вместо снятой рамки, чтобы подпись не сдвинулась.
- Мелкие кнопки фиксированной ширины (стрелки раскрытия, ручка перетаскивания, полоса глав Code story, края Story view)
  — только радиус, без отступа: отступ сломал бы их ширину.
- Заголовок записи памяти Claude и кнопка черновика Product Session — блоки с `--flush` и `width: calc(100% + 16px)`:
  текст стоит на прежнем месте.
- Строки списков с полосой выбора слева (Acceptance, PR inbox) и дорожки таймлайнов (Flight Recorder, Work track)
  оставлены прямоугольными — исключения в test-е с причиной.

Исправленные места (было → стало):

| Место | Было | Стало |
| --- | --- | --- |
| `project-panel/project-panel.css:73` вкладки панели | вуаль прямоугольником, линия выбора — `border-bottom` | `.w-hover-block` (радиус), линия — `::after` (`:89`), снизу 2 px отступа |
| `project-panel/project-panel.css:216` «← Work», «← Back» | padding 0, вуаль | `.w-link` |
| `project-panel/project-panel.css:333` «Open Session», «Open in the Orchestrator», «Open Ticket», «Open on Canvas», «Pin», «Unpin», Card в выборе «+», «Plan your first epic →», «N more in Pipeline» | padding 0, вуаль | `.w-link` |
| `project-panel/project-panel.css:549` действия Needs you и Resume (`NeedsYou.tsx`, `ResumeAsk.tsx`), с вошедшими из main (Ticket 220) «Done», «Open» и «Details» | padding 0, вуаль | `.w-link` |
| `project-panel/project-panel.css:610` ссылка «Decision» в Needs you (из main, Ticket 220; `<a href>`) | вуаль на ссылке | `.w-link` (подчёркнута и в покое) |
| `project-panel/project-panel.css:629` «Waiting (N)» (из main, Ticket 220; `Waiting.tsx`) | padding 0, вуаль | `.w-link` |
| `project-panel/project-panel.css:700` «View all», «N Code stories since yesterday →» | padding 0, вуаль | `.w-link` |
| `project-panel/project-panel.css:723` плитки Results (с «Preview on the other Machine») | padding 0, вуаль на рамке и подписи без радиуса | `.w-hover-block .w-hover-block--flush`, `gap` сетки `12px 16px` (`:713`) |
| `results/library.css:123`, `Library.tsx` плитки Library | то же | `.w-hover-block .w-hover-block--flush`, `gap` `12px 16px` |
| `canvas/badges/needs-permission.css:2` значки-кнопки на Node (Needs permission, Waits for answer, review threads, GitHub sign-in) | радиус только на фокусе, hover — прямоугольник | `border-radius: var(--radius-button)` и в покое |
| `results/library.css:191` «← Library» | padding 0, вуаль | `.w-link` |
| `assistant/assistant.css:387` «Show» / «Hide» скрытых советов | padding 0, вуаль | `.w-link` |
| `autopilot/autopilot-modal.css:129` «change in Modes» | padding 0, вуаль | `.w-link` |
| `autopilot/autopilot-modal.css:211` ручка очереди | вуаль без радиуса | `border-radius: var(--radius-chip)` |
| `canvas/overlays/first-epic.css:3` подпись первого Epic-а | padding 0, вуаль | `.w-link` |
| `changes/changes.css:226` строки дерева файлов | hover-фон без радиуса | `border-radius: var(--radius-button)` |
| `changes/changes.css:359` стрелка раскрытия файла | вуаль без радиуса | `border-radius: var(--radius-chip)` |
| `changes/changes.css:388` ссылки Changes и PR review (`DiffPane.tsx`, `Tray.tsx`, `LineComment.tsx`, `DraftComment.tsx`, `review-comments.tsx`) | padding 0, вуаль | `.w-link` |
| `claude-memory/claude-memory.css:115` заголовок записи | padding 0, вуаль впритык | `.w-hover-block .w-hover-block--flush` |
| `claude-memory/claude-memory.css:141` ссылка на Session | padding 0, вуаль | `.w-link` |
| `flight-recorder/flight-recorder.css:222`, `:689` ссылки | padding 0, вуаль | `.w-link` |
| `flight-recorder/flight-recorder.css:342` стрелка раскрытия | вуаль без радиуса | `border-radius: var(--radius-chip)` |
| `product/mind-map.css:359` «Legend», `:529` ссылки карточки | padding 0, вуаль | `.w-link` |
| `session/session.css:727` черновик Product Session | padding 0, вуаль впритык | `.w-hover-block .w-hover-block--flush` |
| `session/session.css:1664` ссылки notice («Open Health check», «Copy details») | padding 0, вуаль | `.w-link` |
| `stories/stories.css:47` глава в полосе, `:190` края Story view | вуаль без радиуса | `border-radius: var(--radius-button)` |
| `work-track/work-track.css:270` ссылка Limits | padding 0, вуаль | `.w-link` |
| `work-track/work-track.css:431` стрелка дорожки | вуаль без радиуса | `border-radius: var(--radius-chip)` |

Пункт 4 дёшев: `test/unit/hover-shape.test.ts` читает CSS renderer-а и перечисляет правила `:hover` с фоном или
`box-shadow` у элемента без радиуса и кнопки, сброшенные в голый текст (`padding: 0` и фон `none`) без радиуса; радиус
считается только из правил без `:hover` и `:focus` (раунд 2: иначе радиус фокуса плитки прятал её `padding: 0`);
исключения — два списка в test-е с причиной у каждого, и test требует, чтобы каждое исключение ещё совпадало с
правилом. `test/e2e/controls.spec.ts` получил пробы блока (вуаль, радиус 6 px, отступ 6/8 px) и ссылки (подчёркивание
на hover и на фокусе клавиатуры, нет вуали, кольцо 2 px) в обеих темах; локально e2e не запускался — его гоняет CI.

Снимки до и после — `../evidence/221-before-dark.png`, `../evidence/221-after-dark.png` (и светлая тема:
`../evidence/221-before-light.png`, `../evidence/221-after-light.png`). Это не живое приложение: разметка панели Work
с классами компонентов и настоящими `tokens.css`, `primitives.css`, `project-panel.css` (до — из `origin/main`) в
headless Chromium Playwright, `colorScheme: 'dark'`; hover на плитке, вкладке «Context» и «Open Ticket» поставлен через
CDP `CSS.forcePseudoState` — по одной панели на каждый.
