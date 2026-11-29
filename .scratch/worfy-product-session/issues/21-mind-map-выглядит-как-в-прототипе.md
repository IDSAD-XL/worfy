# 21 — Mind map выглядит как в прототипе: узлы, связи, легенда

Type: task
Status: done 2026-11-29T05:28Z
PR: #1696
Branch: worfy-product-session/21
Blocked by: 08
Source: [spec.md](../spec.md), «Решения владельца 2026-11-08: экран как в прототипе»; «Что видит владелец»; прототип —
Card «Прототип: Product Session + Mind map» (`card-2dffdc46`)

Не платформенный Ticket. Глубина ревью — `medium`; снимок экрана и взгляд владельца.

## Что происходит

- Mind map рисуют `src/renderer/product/MindMap.tsx`, `mind-map-layout.ts` и `mind-map.css` (Ticket 08, PR #1648;
  Ticket 09 добавил перетаскивание и сворачивание). По содержанию он совпадает с прототипом: виды узлов и значки
  ✦ ? ! ✓ ✕, «Tree · Graph», zoom, «Fit», легенда, связь «заменило», карточка узла.
- Владелец 2026-11-08 посмотрел готовый экран: «Сам канвас с нодами и связями тоже должны выглядеть как на
  прототипе». То есть отличается вид: форма и цвет узлов, линии и стрелки связей, корень, крупные узлы карты,
  зачёркнутые отклонённые, легенда, фон холста.

## Что делаем

1. Сверить вид Mind map с прототипом по самому файлу Card
   (`<папка Card-ов Project-а>/card-2dffdc46/index.html`, его SVG-холст, стили узлов и связей) — список отличий в
   «Итог».
2. Привести вид к прототипу: форма, размер, цвет и значок узла по виду и статусу; корень-тема и крупные узлы Ticket-ов
   карты; линии «из чего выросло» и отдельная стрелка «заменило»; отклонённое Решение — серое и зачёркнутое; легенда;
   фон холста. Цвета — через токены темы приложения (светлая и тёмная), где они есть.
3. Поведение не меняется: раскладка «Tree · Graph», zoom, pan, «Fit», «Hide rejected», перетаскивание, сворачивание,
   карточка узла, Tab / Enter / Escape, подсветка узлов от чипов чата.
4. Страница `docs/features/product-session.md` и `ru/` копия — если описание вида меняется.
5. Снимки экрана (светлая и тёмная тема, fixture-тема со всеми видами узлов, отклонённым Решением и связью
   «заменило»; без личных данных) — в «Итог»; владелец смотрит экран в Mac Stable.

## Готово, когда

- [ ] Список отличий от прототипа и что сделано с каждым — в «Итог».
  - evidence: commit pass · Mind map review round 1: readable rejected text, real-ELK Tree test, chip icon, old places (worfy-product-session 21) · - - · 081f2f4e5d121be67985e35ee463b59f22da8a22
- [ ] Unit test-ы Mind map зелёные; новые test-ы на вид, который несёт смысл (класс или атрибут вида и статуса узла,
      зачёркнутое отклонённое, стрелка «заменило» отличается от обычной связи).
  - evidence: test-run pass · `pnpm test` exit 0 · mac - · 081f2f4e5d121be67985e35ee463b59f22da8a22
- [ ] Снимки экрана в светлой и тёмной теме, просмотренные исполнителем.
  - evidence: screenshot pass · `../evidence/21-mind-map-light.png` light theme, Tree left to right, rejected text readable · mac dev · 081f2f4e5d121be67985e35ee463b59f22da8a22 · scrub: 2026-11-09
  - evidence: screenshot pass · `../evidence/21-mind-map-dark.png` dark theme, Tree left to right · mac dev · 081f2f4e5d121be67985e35ee463b59f22da8a22 · scrub: 2026-11-09
  - evidence: screenshot pass · `../evidence/21-mind-map-dark-graph.png` dark theme, Graph, about 60 % · mac dev · 081f2f4e5d121be67985e35ee463b59f22da8a22 · scrub: 2026-11-09
  - evidence: screenshot pass · `../evidence/21-prototype-dark.png` the prototype at the same zoom · mac dev · 081f2f4e5d121be67985e35ee463b59f22da8a22 · scrub: 2026-11-09
- [ ] (manual) Владелец в Mac Stable: Mind map выглядит как в прототипе.
  - needs: mac stable
- [ ] `pnpm lint`, `pnpm typecheck`, `pnpm test` — exit 0; `ci-ok` на PR зелёный.

Шаги приёмки владельца — из `.scratch/owner-acceptance-guides.md` (перенесены 2026-11-24, `worfy-acceptance` 08): подготовка Orchestrator-а — пункты без метки, шаги владельца — пункты с меткой, по одному на шаг.

- [x] (manual) Сделай: сравни «Tree» с картой прототипа рядом → Должно быть: форма по виду — Idea капсула, Question
      шестиугольник с пунктиром, Objection скошенный прямоугольник, Decision прямоугольник с малыми углами; цвета — Idea
      голубая, Question янтарная, Decision лаймовая, Objection розовая, отклонённое серое; у принятого Decision контур
      толще. Отличия от прототипа, которые оставлены решениями (не Fail): текст «Tree» 15 px и «Graph» 12 px против
      12,5 px (решение 06 spec-а); панель инструментов — полоса над картой, а не поверх неё; метки сворачивания «−» /
      «+N» есть только в приложении.
  - needs: mac
  - evidence: screenshot pass · `../evidence/acc1124-21-6-1.jpg` · mac dev · 2e96e91ac62a3c679526aaa613a069ed60803763 · scrub: 2026-11-24
  - evidence: owner-check pass · 2026-11-24: Delegated by the owner 2026-11-24 («Проведи приемку всего что можешь сам»); checked by the Orchestrator on a dev build of 2e96e91ac: Shapes by data-shape: Idea pill, Question hexagon dashed, Objection slant, Decision box. Strokes: Idea sky blue, Question amber, Decision lime, Objection rose, rejected grey; accepted Decision 2 px vs 1.4 px. · mac dev · 2e96e91ac62a3c679526aaa613a069ed60803763
- [ ] (manual) Сделай: посмотри на связи → Должно быть: «выросло из» — кривая с серой стрелкой у ребёнка; «Replaces» —
      красный пунктир с красной стрелкой от «Mind map 60 / чат 40…» к отклонённому Решению, как в прототипе.
  - needs: mac stable
  - evidence: owner-check fail · 2026-11-24: Delegated by the owner 2026-11-24 («Проведи приемку всего что можешь сам»); the Orchestrator saw on a dev build of 2e96e91ac: Grew-from: grey curves with grey arrowheads, fine. Replaces in Tree: the split node sits right under the rejected Decision, so it is an 11 px path: just a tiny red arrowhead, no visible dashed line. · mac dev · 2e96e91ac62a3c679526aaa613a069ed60803763
- [x] (manual) Сделай: найди легенду внизу слева и щёлкни её заголовок → Должно быть: заголовок «Legend · click a node
      for details», строки «Idea — what could be done», «Question — not decided», «Decision accepted», «Decision
      rejected», «Objection», «Grew from», «Replaces» с образцами; щелчок сворачивает и разворачивает. Фон карты в точках.
  - needs: mac
  - evidence: screenshot pass · `../evidence/acc1124-21-8-1.jpg` · mac dev · 2e96e91ac62a3c679526aaa613a069ed60803763 · scrub: 2026-11-24
  - evidence: screenshot pass · `../evidence/acc1124-21-8-2.jpg` · mac dev · 2e96e91ac62a3c679526aaa613a069ed60803763 · scrub: 2026-11-24
  - evidence: owner-check pass · 2026-11-24: Delegated by the owner 2026-11-24 («Проведи приемку всего что можешь сам»); checked by the Orchestrator on a dev build of 2e96e91ac: Legend at bottom left: header «Legend - click a node for details» (CSS uppercase), 7 rows with 7 samples; header click collapses (0 rows) and expands (7); dotted background pattern present. · mac dev · 2e96e91ac62a3c679526aaa613a069ed60803763
- [x] (manual) Сделай: щёлкни узел, потом наведи на другой → Должно быть: выбранный — толстый контур и свечение цветом
      вида; наведённый — контур толще.
  - needs: mac
  - evidence: screenshot pass · `../evidence/acc1124-21-9-1.jpg` · mac dev · 2e96e91ac62a3c679526aaa613a069ed60803763 · scrub: 2026-11-24
  - evidence: owner-check pass · 2026-11-24: Delegated by the owner 2026-11-24 («Проведи приемку всего что можешь сам»); checked by the Orchestrator on a dev build of 2e96e91ac: Clicked Decision: class selected, stroke 2.6 px, drop-shadow glow in lime; hovered Question stroke 2.4 px vs 1.4 px plain. · mac dev · 2e96e91ac62a3c679526aaa613a069ed60803763
- [ ] (manual) Сделай: попроси Orchestrator-а включить светлую тему и посмотри ту же карту → Должно быть: цвета видов
      различимы, текст отклонённого Решения читается (серый, но не бледный). Прототипа в светлой теме нет — суди на глаз.
  - needs: mac stable

## Тесты

- Unit test-ы Mind map (`test/unit/mind-map-view.test.tsx`, `mind-map-hand.test.tsx`, `mind-map-layout.test.ts`, `product-session-panel.test.tsx`),
  `test/e2e/product-session.spec.ts`.

## Где в коде

- `src/renderer/product/MindMap.tsx`, `src/renderer/product/mind-map-layout.ts`, `src/renderer/product/mind-map.css`
- `test/unit/mind-map*.test.tsx`
- `docs/features/product-session.md`, `docs/features/ru/product-session.md` (только если описание вида меняется;
  Ticket 19 правит те же страницы — merge второго PR после rebase)

## Итог

Вид Mind map сверен с файлом Card-а прототипа (`card-2dffdc46/index.html`: SVG-холст, стили `.node`, `.edge`, `.legend`,
`.map`). Поведение не менялось: раскладка, zoom, pan, «Fit», «Hide rejected», перетаскивание, сворачивание, карточка
узла, клавиатура, подсветка от чипа — прежние test-ы зелёные.

Отличия и что сделано с каждым:

1. **Форма узла.** Было: у всех узлов один прямоугольник с цветной полосой слева. В прототипе форма по виду. Сделано:
   контур SVG `nodeShape` — Idea капсула, Question шестиугольник с пунктирным контуром, Objection скошенный
   прямоугольник, Decision прямоугольник с малыми углами, тема и Ticket-ы — прямоугольники с большими углами.
2. **Заливка.** Было: общий `surface-raised`. В прототипе — оттенок цвета вида. Сделано.
3. **Цвета видов.** Было: Idea фиолетовая, Question синий, Objection оранжевое. В прототипе Idea голубая, Question
   янтарный, Decision лайм, Objection розовое, отклонённое серое. Сделано: Question — `blocked-*`, Decision — `ready-*`,
   отклонённое — `span-hatch` и `sidebar`, «Replaces» — `span-problem`; у Idea и Objection свои переменные Mind map
   (значения прототипа для тёмной темы и более тёмные для светлой). Токены `kind-session` и `kind-orchestrator` с теми же
   цветами не взяты: ADR-0077 оставляет роли `kind-*` только для типа Node-а на Canvas.
4. **Значок.** Было: цветной символ без фона. В прототипе символ цвета фона в круге цвета вида. Сделано; у Ticket-а
   номер в капсуле.
5. **Корень.** Было: значок ◆, жирность 700. В прототипе без значка, 600, фон `selected`, контур `border-strong`. Сделано.
6. **Ticket-ы карты.** В прототипе их нет. Сделано в том же стиле: крупный прямоугольник, янтарь `span-ci` и его оттенок.
7. **Принятое Decision.** В прототипе контур толще (2 px). Сделано.
8. **Отклонённое Decision.** Было: пунктир, фон холста, серый текст. В прототипе серый пунктир, бледность 0,62, текст
   зачёркнут серой линией. Сделано (`<s>` остался — его читает screen reader). Бледность 0,62 — только у контура и
   значка, не у текста (ревью, раунд 1): с бледным текстом контраст падал до 2,48:1 (светлая) и 3,18:1 (тёмная). Текст
   полной непрозрачности цвета `text-muted` на бледной заливке (`sidebar` с непрозрачностью 0,62 поверх `canvas`):
   светлая — #636366 на #eeeef1, 5,17:1; тёмная — #9c968d на #131211, 6,38:1. Оба не ниже 4,5:1.
9. **Связь «выросло из».** Было: ломаная `smoothstep` без стрелки. В прототипе кривая с серой стрелкой у ребёнка.
   Сделано: кривая React Flow `default`, свои маркеры.
10. **Связь «Replaces».** Было: серый пунктир со стандартной стрелкой. В прототипе красный пунктир с красной стрелкой.
    Сделано.
11. **Выбранный узел.** Было: обводка `selected`, в тёмной теме почти не видна. В прототипе контур 2,6 px и свечение
    цветом вида. Сделано; фокус клавиатуры — отдельная обводка `accent`.
12. **Подсветка от чипа.** Было: пунктирная обводка. В прототипе свечение 6 px и контур 2,4 px. Сделано. Наведение —
    контур 2,4 px, как в прототипе.
13. **Свёрнутая ветка.** Было: тень-стопка прямоугольником. Сделано: второй контур той же формы со сдвигом (в прототипе
    сворачивания нет).
14. **Фон холста.** Было: фон React Flow без точек. В прототипе `canvas` с точками `canvas-dot`, шаг 22 при 100 %.
    Сделано: `Background` с размером точки, не зависящим от zoom. Найдено на снимке: id узора точек совпадал с узором
    Canvas-а, и точки не рисовались; у фона Mind map теперь свой id.
15. **Легенда.** Было: вертикальный список символов без строки «Grew from». В прототипе строка с переносом внизу
    слева, полупрозрачный фон, заголовок прописными «Легенда · клик по узлу — подробности», образцы формы каждого вида и
    обеих связей. Сделано; тексты английские: «Legend · click a node for details», «Idea — what could be done»,
    «Question — not decided», «Grew from», «Replaces».
16. **Отступы текста.** Было: 34 px у всех видов. В прототипе у скошенных сторон отступ больше. Сделано: `NODE_PAD` по
    виду, `nodeSize` считает строки с ним.
17. **Направление Tree** (после первого взгляда Orchestrator-а на снимки). Было: Tree рос сверху вниз. В прототипе
    дерево растёт слева направо: корень у левого края, «выросло из» выходит справа из узла и входит слева в ребёнка.
    Сделано: ELK `mrtree` с `direction: RIGHT`, синхронная раскладка тоже по столбцам, входы и выходы связей
    слева и справа, «Replaces» — между верхней и нижней сторонами. Столбцы разнесены, как в прототипе: `mrtree`
    ставит столбцы через тот же промежуток, что и узлы в столбце, поэтому ELK получает узел шире на 36 px и
    `layoutElk` эту прибавку снимает. Graph в прототипе радиальный (силовая раскладка), а не сверху вниз; у нас Graph
    остался послойным слева направо, так что оба вида растут в одну сторону и отличаются раскладкой.

Ревью, раунд 1, ещё три правки:

- Значок в круге — только на карте и в карточке узла. Чипы в чате оставили прежний простой символ: у чипов прототипа
  круга нет (там цветной квадрат), так что стиль карты на них не переносится.
- Путь ELK для Tree теперь проверяет test с настоящим elkjs (`test/unit/mind-map-layout.test.ts`): каждый ребёнок
  начинается не меньше чем на 48 px правее родителя, и размер каждого узла равен `nodeSize`. Оба mutant-а красные:
  `'elk.direction': 'DOWN'` и «`layoutElk` не снимает прибавку 36 px».
- Места узлов, перетащенных в прежнем Tree сверху вниз, в новой раскладке ничего не значат. Экран теперь пишет вместе с
  `x` и `y` метку `"placed": 2` (`MIND_MAP_PLACED`, `src/shared/product/mind-map.ts`). Место без метки не
  учитывается, узел раскладывается заново, а следующее перетаскивание пишет место с меткой. Это самый малый вариант:
  одно необязательное поле в формате файла, писатель `layoutChange` и проверка в `withFilePlaces`. Старая версия
  worfy поле молча отбросит при чтении, и узел снова встанет по раскладке.

Не менялось (поведение или прежние решения владельца):

18. Размер текста: в прототипе 12,5 px. В приложении Tree 15 px и Graph 12 px (решение 06). Ширина узлов — прежняя.
19. Панель инструментов: в прототипе плавающая панель поверх карты, в приложении полоса над картой. В список ticket-а
    (узлы, связи, легенда, фон) она не входит.
20. Анимации появления узла и смены статуса, подсветка связей выбранного узла — это поведение.
21. Метка сворачивания (− / +N) есть только в приложении (Ticket 09), оставлена.

«Fit» после позднего ELK проверен в собранном приложении на fixture-теме с новым направлением: и до нажатия «Fit»
(после ответа ELK), и после него все 11 узлов внутри панели, 0 за краем, 54 %. Высота узлов изменилась мало: строки
теперь считаются с отступами по виду. Первый fit до ответа ELK (замечание Ticket 19: «Fit» до 125 %) этим ticket-ом не
менялся.

Gate fast был красным на lint: `evidence-check --changed` требует для каждой добавленной картинки свою строку
`evidence: screenshot … · scrub:` с путём в backticks. Первая строка называла четыре снимка одной строкой и без
backticks. Теперь у каждого снимка своя строка, gate fast зелёный.

Снимки (fixture-тема без личных данных; прототип — тот же масштаб, около 60 %; название второго проекта владельца
заменено словами «второй проект»):
[светлая, Tree](../evidence/21-mind-map-light.png) · [тёмная, Tree](../evidence/21-mind-map-dark.png) ·
[тёмная, Graph](../evidence/21-mind-map-dark-graph.png) · [прототип](../evidence/21-prototype-dark.png).

- Пункт 5 «Готово, когда» — pending evidence, PR #1696 merged: исполнительский пункт без строки Evidence, взгляда владельца не требует (worfy-dev-speed 08, 2026-11-29).
