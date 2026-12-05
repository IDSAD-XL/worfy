# 05 — Popover «путь»: ряд Stages с дугами и список попыток, по нажатию на `↺N`

Type: task
Status: claimed 2026-12-05T04:40Z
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
- [ ] Component test: Ticket в Done — индикатор чтения, потом путь.
- [ ] axe без нарушений; popover открывается с клавиатуры; Stages и причины есть текстом.
- [ ] e2e: popover «путь» открывается в Node поверх соседних Node-ов, по образцу e2e popover-а «N sessions».
- [ ] `pnpm lint`, `pnpm typecheck`, `pnpm test` — exit 0; `ci-ok` зелёный на head PR.
