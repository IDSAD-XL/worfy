# 221 — Hover: у блоков отступ и радиус, у текстовых ссылок подчёркивание

Type: task
Status: open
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
- [ ] Список исправленных мест с `file:line` — в «Итог».
- [ ] Test правил hover (пункт 4) или в «Итог» — почему он не дешёв; e2e `controls.spec.ts` проверяет ссылку и блок.
- [ ] Снимки до и после в тёмной теме — снимки агента из test-а (Playwright, `colorScheme: 'dark'`), не живого
      приложения: панель Work с hover на плитке, вкладке и ссылке; в `.scratch/worfy-polish/evidence/221-*.png`.
- [ ] `pnpm lint`, `pnpm typecheck`, `pnpm test` — exit 0; `ci-ok` зелёный на head PR.
- [ ] (вручную) Сделай: на Mac Stable после обновления до main наведи указатель на плитку Results, вкладку панели,
      «View all» и «Open Ticket» в тёмной теме → Должно быть: у плитки и вкладки hover со скруглёнными углами и
      отступом, у ссылок — подчёркивание без прямоугольника.
  - needs: mac stable

## Решения владельца

2026-12-06, по снимкам Work panel: блоки на hover — отступ и радиус, как строки In work; текстовые ссылки —
подчёркивание, без прямоугольника фона.

## Итог
