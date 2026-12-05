# 05 — Popover «путь»: ряд Stages с дугами и список попыток, по нажатию на `↺N`

Type: task
Status: done 2026-12-05T07:05Z
PR: #2658
Branch: worfy-ticket-path/05
Blocked by: 03, 04
Source: [spec.md](../spec.md), «Ticket-ы», 5; «Решение», пункт 3; «Решения владельца», 2026-12-04, ответ на вопрос 3
(«Согласен, граф тут не несет пользы»); «Решено советником» («Время Stage», «Содержимое», «Вид»); «Решения по
реализации» («Popover „путь“»); «Решения по test-ам», Seam 3 и Seam 4; истории 2–7, 11, 13, 14, 15; «Волны», Wave 4;
[прототип](../../../docs/product/affectui/prototype-ticket-path.html), вариант A

Кто: агент. Глубина ревью — `medium`.

## Что происходит

- Путь Ticket-а нигде на Canvas не виден. Popover «N sessions» на карточке Ticket-а — образец того, как popover kit-а
  встаёт в Node; у него есть e2e на слои (`test/e2e/layers-popover.spec.ts`).
- Модель пути — Ticket 01, данные — reader Ticket-а 03, `↺N` — Ticket 04.

## Что строить

1. Нажатие на `↺N` (щелчком и клавишей) открывает popover «путь» — popover kit-а в Node, как popover «N sessions».
2. Вид — вариант A прототипа, без вкладки Graph:
   - Stages в ряд, у каждой время и число попыток, у CI — число запусков и красных;
   - одна дуга на пару «откуда → куда» со счётом возвратов; причины строкой под дугами;
   - под рядом — список попыток по времени, с причиной каждого возврата; «новый commit · причина неизвестна»
     там, где причины нет; время «≈», где оно приблизительное.
3. Ticket в Done: пока reader читает путь, popover показывает индикатор чтения, а не пустоту.
4. Только имена Stages и причины, без аргументов tools. Stages окрашены, как в Stepper-е; вид на токенах worfy.
5. Linked machine показывает popover так же.

## Где в коде

- `src/renderer/pipeline/Stepper.tsx` — `↺N`, место нажатия
- `src/renderer/canvas/nodes/TicketNode.tsx` — карточка Ticket-а
- `src/renderer/canvas/badges/SessionHistory.tsx` и `src/renderer/canvas/session-history.tsx` — popover «N sessions»,
  образец
- `src/renderer/theme/kit/Popover.tsx` — popover kit-а
- `test/e2e/layers-popover.spec.ts` — e2e popover-ов на слои, образец Seam 4
- `docs/product/affectui/prototype-ticket-path.html` — прототип, вариант A (только вид, данные в нём выдуманы)

## Готово, когда

- [ ] Component test-ы: ряд Stages с временем и попытками, у CI — запуски и красные; дуги со счётом; список попыток с
      причинами; «новый commit · причина неизвестна»; «≈».
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/ticket-path-popover.test.tsx` exit 0 · mac - · 09902ad99205fa5ac0fba544b60ce2b2187cd0e1
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/ticket-path-popover.test.tsx` exit 0 · mac - · 15469f2208c16305937cddd6bf83c8977d4b7303
  - evidence: review pass · PR #2658 · - - · 5e0cb3d894cfad12812c301a08095db464970f97
- [ ] Component test: Ticket в Done — индикатор чтения, потом путь.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/ticket-path-popover.test.tsx` exit 0 · mac - · 09902ad99205fa5ac0fba544b60ce2b2187cd0e1
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/ticket-path-popover.test.tsx test/unit/ticket-card.test.tsx` exit 0 · mac - · 15469f2208c16305937cddd6bf83c8977d4b7303
  - evidence: review pass · PR #2658 · - - · 5e0cb3d894cfad12812c301a08095db464970f97
- [ ] axe без нарушений; popover открывается с клавиатуры; Stages и причины есть текстом.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/ticket-path-popover.test.tsx test/unit/ticket-stepper.test.tsx test/unit/ticket-card.test.tsx` exit 0 · mac - · 09902ad99205fa5ac0fba544b60ce2b2187cd0e1
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/ticket-path-popover.test.tsx test/unit/ticket-stepper.test.tsx test/unit/ticket-card.test.tsx` exit 0 · mac - · 15469f2208c16305937cddd6bf83c8977d4b7303
  - evidence: review pass · PR #2658 · - - · 5e0cb3d894cfad12812c301a08095db464970f97
- [ ] e2e: popover «путь» открывается в Node поверх соседних Node-ов, по образцу e2e popover-а «N sessions».
  - evidence: review pass · PR #2658 · - - · 5e0cb3d894cfad12812c301a08095db464970f97
- [ ] `pnpm lint`, `pnpm typecheck`, `pnpm test` — exit 0; `ci-ok` зелёный на head PR.
  - evidence: ci-check pass · https://github.com/IDSAD-XL/worfy/actions/runs/47482643557/job/145559815050 · ci - · 5e0cb3d894cfad12812c301a08095db464970f97

## Итог

Popover «путь» — новый компонент `src/renderer/pipeline/TicketPath.tsx` и `ticket-path.css`:

- Нажатие. Флаг Stepper-а на карточке (`Stepper.tsx`, проп `path`) — теперь `<button>` и trigger popover-а kit-а
  с `inNode`, как «N sessions»: щелчок, Enter или Space открывают «Path of `<epic>/<NN>`». Клик по флагу не доходит до
  Node (`stopPropagation`, класс `nodrag`): Node не выделяется и не уходит в focus mode. Класс `nokey` у кнопки и у
  popover-а: клавиши не выделяют Node и стрелки внутри popover-а его не двигают (React Flow пропускает `.nokey`).
  Подпись для screen reader-а — «3 returns to an earlier Stage: show the path». Без пропа `path` (Pipeline board и все
  прочие места) флаг остаётся меткой `role="img"`, как раньше. `TicketNode.tsx` передаёт `path` — проект, Epic, номер и
  заголовок Ticket-а.
- Ticket в Done, чей путь не прочитан (после перезапуска reader опрашивает только Ticket-ы в работе): на месте флага
  кнопка — серый `↺` в цветах done, подпись «Show the path». Popover читает путь по запросу; когда приходит счёт
  возвратов, кнопка становится `↺N`, а открытый popover остаётся открытым. Высота карточки (`ticket-card.ts`) учитывает
  эту кнопку как `↺`; Ticket-ы с `returns` 0 и без счёта по-прежнему одной высоты.
- Флаг-кнопка: при наведении цвета не меняются (контраст текста как у флага), только обводка `currentColor`; шрифт —
  longhand-свойствами, чтобы строка флага осталась 14 px.
- Данные. При каждом открытии popover спрашивает `ticketPath.get` и слушает `ticketPath.changed` только своего
  Project-а и своего Ticket-а (`<epic>/<NN>`). Ответ `reading` (Ticket в Done, который reader ещё не держит) — строка
  `role="status"` «Reading the path of `<epic>/<NN>`…», пока main не пришлёт путь. Путь, пришедший событием раньше
  ответа `reading`, этим ответом не затирается. Закрытый popover содержимого не рисует, поэтому каждое открытие читает
  заново. Пока он открыт, он держит Project открытым для reader-а (`useTicketReturns`), чтобы путь, прочитанный по
  запросу, дошёл до окна. Linked machine идёт тем же путём: оба канала `project`/`read`, `renderer/ipc.ts` направляет их
  на Machine окна.
- Вид — вариант A прототипа без вкладки Graph. Строка под заголовком: число возвратов (и сколько без известной причины),
  время от первого события, текущая Stage и попытка или `done`. Ниже — ряд Stages с дугами `StageRowView` Ticket-а 02. Под ним
  список «Attempts»: `#N`, Stage, у CI — запуски и красные, время, `≈` у приблизительного; возврат стоит под попыткой,
  которую он закончил: «back to `<Stage>` · `<причина>`», в том числе «new commit · reason unknown». Ошибки источников
  (`problems`) — списком под путём; путь, который не прочитан, — `role="alert"` с причиной (через `readableReason`:
  недоступная Linked machine — «`<Machine>` is unreachable»). Заголовок popover-а — `h3`.
- `StageRow.tsx`: у Stage с `ci` под попытками строка «N runs, M red». В Run history у Stage spans `ci` всегда `null`,
  поэтому там ничего не меняется.
- Feature page `docs/features/workflow.md` (английская): абзац «The path of a Ticket» и подпись флага на карточке.
  Русский перевод — Ticket 07.
- Test-ы: `test/unit/ticket-path-popover.test.tsx` (23: ряд, дуги, попытки, «≈», «причина неизвестна», Done с
  индикатором, чужой Ticket и Project, повторное открытие, ошибка, клавиатура, axe, заголовок, кнопка Ticket-а в Done;
  на React Flow — клик и клавиши не выделяют и не двигают Node; контраст флага в покое и при наведении в обеих темах,
  строка 14 px), карточка — в `test/unit/ticket-stepper.test.tsx`; в `test/unit/ticket-card.test.tsx` подписи флага
  обновлены под кнопку и добавлен test места для кнопки Ticket-а в Done. e2e `test/e2e/ticket-path-popover.spec.ts`
  (щелчок и Enter, popover поверх соседних Node-ов и внутри окна, Node не выделен, фокус внутри, Esc возвращает фокус на
  флаг) локально не запускался — только в CI, поэтому у пункта 4 нет строки evidence.

Выбор, где Ticket молчит:

- Popover открывает и голый `↺` (Ticket в rework, путь ещё не прочитан): иначе до первого чтения нажимать было бы не на
  что.
- Кнопка Ticket-а в Done — серый `↺`, а не слово: она шириной с `↺`, так что высота карточки меняется только у Done с
  очень длинным именем последней Stage. Ticket в работе без возвратов и без rework кнопки не получает — показывать
  нечего, карточка как раньше.
- Время строки под заголовком — от начала первой попытки до конца последней; `≈`, если приблизительна одна из этих двух
  границ.
- Возврат относится к последней попытке, начавшейся строго раньше его времени.
- Ширина popover-а — по содержимому, от 360 до 760 px в пределах окна, чтобы ряд Stages реже прокручивался.

Файлы вне «Где в коде»: `src/renderer/pipeline/TicketPath.tsx` и `ticket-path.css` (новые),
`src/renderer/pipeline/stepper.css`, `src/renderer/flight-recorder/StageRow.tsx` и `stage-row.css` (запуски CI),
`src/renderer/canvas/ticket-card.ts` (место для кнопки Ticket-а в Done, review round 1),
`docs/features/workflow.md`, `test/unit/ticket-path-popover.test.tsx`, `test/unit/ticket-stepper.test.tsx`,
`test/unit/ticket-card.test.tsx`, `test/e2e/ticket-path-popover.spec.ts` (новый, по образцу `layers-popover.spec.ts`:
в том файле нет Pipeline и `gh`, без которых флага нет).
