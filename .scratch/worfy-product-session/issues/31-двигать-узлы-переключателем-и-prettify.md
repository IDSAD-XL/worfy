# 31 — двигать узлы Mind map только с переключателем «Move nodes»; кнопка «Prettify» раскладывает карту заново

Type: task
Status: done 2026-11-29T05:28Z
PR: #1740
Branch: worfy-product-session/31
Blocked by: None — can start immediately
Source: владелец 2026-11-09, дословно: «возможность перетаскивать ноды в продакт сессии нужно сделать переключалкой
сверху, по дефолту запрещено, и добавить кнопку prettify которая сама расставит диаграмму, если вдруг юзер подвигал все
и сбил расположения»; [spec.md](../spec.md)

Не платформенный Ticket (правка renderer и схемы канала `product.layout`, без путей и процессов ОС). Глубина ревью —
`medium`; снимок экрана.

## Что происходит

- Узел `mind-map.json` на Mind map двигается мышью всегда (Ticket 09): случайный drag по узлу вместо drag-а по фону
  сдвигает узел, а в «Tree» ещё и пишет его место в файл (`x`, `y`, `placed: 2`). Вернуть раскладку некуда: места
  из файла убирает только ручная правка файла.
- В «Graph» drag двигает узел до следующей раскладки и ничего не пишет (Ticket 26, `graphMoves` в
  `src/renderer/product/MindMap.tsx`); сбросить такие сдвиги можно только сменой вида.

## Что делаем

Слова UI остаются английскими (`docs/design/BRIEF.md`).

1. В строке инструментов Mind map (рядом с «Tree · Graph», «Hide rejected» и zoom) — переключатель «Move nodes» с иконкой
   руки. По умолчанию выключен: drag по узлу не двигает его и ничего не пишет, а двигает карту, как drag по фону.
   Click по узлу открывает карточку, как раньше; метка сворачивания ветки работает.
2. Переключатель включён — drag двигает узел как сейчас: в «Tree» место пишется в файл, в «Graph» — до следующей
   раскладки.
3. Кнопка «Prettify» снимает ручные места вида на экране и рисует автоматическую раскладку, потом Fit:
   - «Tree»: места узлов из `mind-map.json` (`x`, `y`, `placed`) снимаются одной записью через тот же канал, что пишет
     drag (`product.layout`, форма `{ clearPlaces: true }`), тем же писателем main (`updateMindMap`);
   - «Graph»: сбрасываются сдвиги `graphMoves`; файл не трогается.
   - Ручных мест нет — кнопка неактивна.
4. На экране только для чтения (Linked machine) оба элемента неактивны, tooltip говорит почему.

## Решено без владельца

- **Состояние «Move nodes» не запоминается.** Выключен при каждом открытии карты и при смене темы — так и читается
  «по дефолту запрещено». Смена вида «Tree · Graph» его не сбрасывает.
- **Отмены у Mind map нет** (ни Undo, ни истории правок карты). Поэтому «Prettify» в «Tree», где места в файле
  пропадают насовсем, спрашивает коротко прямо в строке инструментов: «Drop N moved places?» и кнопки «Prettify» /
  «Cancel». В «Graph» сдвиги и так живут до следующей раскладки и ничего не пишут — там без вопроса.
- **Подписи, иконки, tooltip:**
  - «Move nodes» — иконка руки и текст «Move nodes», `aria-pressed`; tooltip выключенного: «Turn on to drag nodes to
    new places. Off: a drag on a node pans the map»; включённого: «Turn off so a drag on a node pans the map».
  - «Prettify» — иконка «искры» и текст «Prettify»; tooltip: «Lay the map out again: drop the places nodes were moved
    to by hand in this view»; неактивной: «No node was moved by hand in this view».
- Пока запись main не вернулась, экран уже рисует автоматическую раскладку; отказ main возвращает места и пишет
  «Could not save the change: …», как при drag.
- Ручные места «Tree» считаются по всем узлам темы, и по скрытым «Hide rejected» или свёрнутой веткой тоже: «Prettify»
  снимает места всех узлов файла.

## Готово, когда

- [ ] Unit test-ы (`test/unit/mind-map-hand.test.tsx`): drag с выключенным «Move nodes» ничего не двигает и не пишет;
  с включённым — двигает и пишет; «Prettify» в «Tree» после подтверждения снимает места файла одной записью
  `{ clearPlaces: true }` («Cancel» не пишет ничего, отказ main возвращает места), а в «Graph» сбрасывает сдвиги без
  записи и без вопроса, и места «Tree» в файле остаются; без ручных мест «Prettify» неактивна; на экране только для
  чтения оба элемента неактивны.
  - evidence: test-run pass · `pnpm test` in gate fast exit 0; test/unit/mind-map-hand.test.tsx 20 passed, 6 mutants killed · mac - · 6635a8f3b
  - evidence: test-run pass · `pnpm test` on 16 Mind map and Product Session files 280 passed exit 0; mind-map-hand 27 tests, 10 review-round mutants killed · mac - · 59a4434dd
- [ ] Contract test `product.layout` (`test/contract/product-layout.test.ts`): `clearPlaces` снимает `x`, `y`,
  `placed` у всех узлов одной записью, остальное байт в байт; `clearPlaces` вместе с `id`, `x` или `collapsed`
  отклоняется схемой.
  - evidence: test-run pass · `pnpm test` in gate fast exit 0; test/contract/product-layout.test.ts 8 passed · mac - · 6635a8f3b
  - evidence: test-run pass · `pnpm test test/contract/product-layout.test.ts` 8 passed exit 0 · mac - · 59a4434dd
- [ ] e2e test (`test/e2e/product-session.spec.ts`): drag при выключенном «Move nodes» не пишет в файл, при
  включённом пишет; «Prettify» снимает место из файла.
  - evidence: test-run pass · `pnpm test:e2e test/e2e/product-session.spec.ts` 8 passed exit 0 · mac dev · 6635a8f3b
  - evidence: test-run pass · `pnpm test:e2e test/e2e/product-session.spec.ts` 8 passed exit 0 (Prettify viewport equals Fit) · mac dev · 59a4434dd
- [ ] Снимок строки инструментов (тёмная тема) в папке вывода test-а, в репозиторий не кладётся.
- [ ] `docs/features/product-session.md` (только английская страница, ADR-0088).
  - evidence: commit pass · Mind map nodes move only with the Move nodes toggle; Prettify lays the map out again (worfy-product-session 31) · - - · 6635a8f3b
- [ ] `pnpm lint`, `pnpm typecheck`, unit test-ы Mind map и renderer Product Session, e2e
  `test/e2e/product-session.spec.ts`, gate fast — exit 0; `ci-ok` на PR зелёный.
  - evidence: gate pass · `gate fast` exit 0 · mac - · 6635a8f3b
  - evidence: test-run pass · `pnpm test:e2e test/e2e/product-session.spec.ts` exit 0 · mac dev · 6635a8f3b
  - evidence: gate pass · `gate fast` exit 0 · mac - · 59a4434dd

Шаги приёмки владельца — из `.scratch/owner-acceptance-guides.md` (перенесены 2026-11-24, `worfy-acceptance` 08): подготовка Orchestrator-а — пункты без метки, шаги владельца — пункты с меткой, по одному на шаг.

- [ ] Orchestrator: вернёт «Tree».
- [x] (вручную) Сделай: наведи на «Move nodes» и «Prettify», потом протащи любой узел → Должно быть: «Move nodes» (иконка
      руки) не нажат, tooltip «Turn on to drag nodes to new places. Off: a drag on a node pans the map»; «Prettify»
      (иконка искры) неактивна, tooltip «No node was moved by hand in this view»; drag по узлу двигает всю карту, узел на
      месте; щелчок по узлу открывает карточку.
  - needs: mac
  - evidence: screenshot pass · `../evidence/acc1124-31-8-1.jpg` · mac dev · 2e96e91ac62a3c679526aaa613a069ed60803763 · scrub: 2026-11-24
  - evidence: screenshot pass · `../evidence/acc1124-31-8-2.jpg` · mac dev · 2e96e91ac62a3c679526aaa613a069ed60803763 · scrub: 2026-11-24
  - evidence: owner-check pass · 2026-11-24: Delegated by the owner 2026-11-24 («Проведи приемку всего что можешь сам»); checked by the Orchestrator on a dev build of 2e96e91ac: «Move nodes» (hand icon) aria-pressed false, title exact; «Prettify» (sparkle) disabled, title «No node was moved by hand in this view»; drag on a node panned the map, node place unchanged; click opened the card. · mac dev · 2e96e91ac62a3c679526aaa613a069ed60803763
- [x] (вручную) Сделай: нажми «Move nodes», перетащи узел «Как выглядит Mind map при сотне узлов…» в сторону → Должно
      быть: узел встал, куда отпустил; «Prettify» активна.
  - needs: mac
  - evidence: screenshot pass · `../evidence/acc1124-31-9-1.jpg` · mac dev · 2e96e91ac62a3c679526aaa613a069ed60803763 · scrub: 2026-11-24
  - evidence: owner-check pass · 2026-11-24: Delegated by the owner 2026-11-24 («Проведи приемку всего что можешь сам»); checked by the Orchestrator on a dev build of 2e96e91ac: Move nodes on; dragged «Как выглядит Mind map…» : node stayed where released (written to mind-map.json, placed 2); Prettify enabled. · mac dev · 2e96e91ac62a3c679526aaa613a069ed60803763
- [x] (вручную) Сделай: нажми «Prettify», потом Escape; снова «Prettify» и в вопросе «Prettify» → Должно быть: в строке
      инструментов «Drop 1 moved place?» с «Prettify» и «Cancel», фокус на «Cancel»; Escape закрыл вопрос, узел на месте;
      после подтверждения узел вернулся в раскладку, карта вписана, «Prettify» снова неактивна.
  - needs: mac
  - evidence: screenshot pass · `../evidence/acc1124-31-10-1.jpg` · mac dev · 2e96e91ac62a3c679526aaa613a069ed60803763 · scrub: 2026-11-24
  - evidence: screenshot pass · `../evidence/acc1124-31-10-2.jpg` · mac dev · 2e96e91ac62a3c679526aaa613a069ed60803763 · scrub: 2026-11-24
  - evidence: owner-check pass · 2026-11-24: Delegated by the owner 2026-11-24 («Проведи приемку всего что можешь сам»); checked by the Orchestrator on a dev build of 2e96e91ac: Prettify → «Drop 1 moved place?» with Prettify and Cancel, focus on Cancel; Escape closed it, node stayed; confirm returned node to layout, map fit, Prettify disabled again. · mac dev · 2e96e91ac62a3c679526aaa613a069ed60803763
- [x] (вручную) Сделай: переключи на «Graph» («Move nodes» остаётся нажатым), перетащи узел, нажми «Prettify» → Должно
      быть: узел вернулся сразу, без вопроса.
  - needs: mac
  - evidence: screenshot pass · `../evidence/acc1124-31-11-1.jpg` · mac dev · 2e96e91ac62a3c679526aaa613a069ed60803763 · scrub: 2026-11-24
  - evidence: owner-check pass · 2026-11-24: Delegated by the owner 2026-11-24 («Проведи приемку всего что можешь сам»); checked by the Orchestrator on a dev build of 2e96e91ac: Graph with Move nodes still pressed: dragged a node, Prettify returned it at once to its layout place, no question shown. · mac dev · 2e96e91ac62a3c679526aaa613a069ed60803763
- [x] (вручную) Сделай: подтверди решение без владельца — Ticket 31, «Решено без владельца»: «Состояние «Move nodes» не
      запоминается». Переключатель выключен при каждом открытии карты и смене темы; смена «Tree · Graph» его не
      сбрасывает → Должно быть: Pass — «подтверждаю», Fail — «в Ticket».
  - needs: mac
  - evidence: owner-check pass · 2026-11-26: все да (decisions list 2026-11-25, item 1) · mac stable · eba77845a211c80d99160cc69be975917d3d29f9
- [x] (вручную) Сделай: подтверди решение без владельца — Ticket 31, «Решено без владельца»: «Отмены у Mind map нет…
      «Prettify» в «Tree»… спрашивает коротко прямо в строке инструментов». В «Graph» без вопроса: там сдвиги и так живут
      до следующей раскладки и в файл не пишутся → Должно быть: Pass — «подтверждаю», Fail — «в Ticket».
  - needs: mac
  - evidence: owner-check pass · 2026-11-26: все да (decisions list 2026-11-25, item 2) · mac stable · eba77845a211c80d99160cc69be975917d3d29f9
- [x] (вручную) Сделай: подтверди решение без владельца — Ticket 31, «Решено без владельца»: «Подписи, иконки, tooltip» —
      иконка руки у «Move nodes», иконка искры у «Prettify» и тексты tooltip из шагов приёмки с «Move nodes» и
      «Prettify» выбраны исполнителем → Должно быть: Pass — «подтверждаю», Fail — «в Ticket».
  - needs: mac
  - evidence: owner-check pass · 2026-11-26: все да (decisions list 2026-11-25, item 3) · mac stable · eba77845a211c80d99160cc69be975917d3d29f9
- [x] (вручную) Сделай: подтверди решение без владельца — Ticket 31, «Решено без владельца»: «Пока запись main не
      вернулась, экран уже рисует автоматическую раскладку; отказ main возвращает места». Ошибка записи — строка «Could
      not save the change: …», как при drag → Должно быть: Pass — «подтверждаю», Fail — «в Ticket».
  - needs: mac
  - evidence: owner-check pass · 2026-11-26: все да (decisions list 2026-11-25, item 4) · mac stable · eba77845a211c80d99160cc69be975917d3d29f9
- [x] (вручную) Сделай: подтверди решение без владельца — Ticket 31, «Решено без владельца»: «„Prettify“ снимает места
      всех узлов файла». И узлов, скрытых «Hide rejected» или свёрнутой веткой → Должно быть: Pass — «подтверждаю», Fail
      — «в Ticket».
  - needs: mac
  - evidence: owner-check pass · 2026-11-26: все да (decisions list 2026-11-25, item 5) · mac stable · eba77845a211c80d99160cc69be975917d3d29f9

## Тесты

- `test/unit/mind-map-hand.test.tsx`, `test/unit/mind-map*.test.tsx`, `test/unit/mind-map-layout.test.ts`,
  `test/unit/product-session-panel.test.tsx`, `test/unit/node-chips.test.tsx` и остальные unit test-ы, что импортируют
  `src/renderer/product`; `test/contract/product-layout.test.ts`; `test/unit/link-access.test.ts`.
- `test/e2e/product-session.spec.ts`.

## Где в коде

- `src/renderer/product/MindMap.tsx` (переключатель, «Prettify», drag только при включённом), `src/renderer/product/mind-map.css`
- `src/shared/ipc/product.ts` (`clearPlaces` в `product.layout`), `src/main/ipc/product.ts`,
  `src/main/mcp/mind-map-server.ts` (`placesCleared`)
- `test/unit/mind-map-hand.test.tsx`, `test/contract/product-layout.test.ts`, `test/e2e/product-session.spec.ts`
- `docs/features/product-session.md`

## Итог

- Пункт 4 «Готово, когда» — pending evidence, PR #1740 merged: исполнительский пункт без строки Evidence, взгляда владельца не требует (worfy-dev-speed 08, 2026-11-29).
