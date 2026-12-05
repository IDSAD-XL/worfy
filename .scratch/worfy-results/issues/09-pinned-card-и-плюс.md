# 09: Pinned Card, «+» в панели и Pin в деталях Card-а

Type: task
Status: claimed 2026-12-05T19:43Z
Branch: worfy-results/09
Blocked by: 05
Source: [spec.md](../spec.md), «Ticket-ы», 09; «Решение», 5; «Решено советником» («Pinned Card», «Linked machine»);
«Решения по реализации» («Права», «Где живёт состояние»); «Решения по test-ам», Seam 3; решение владельца Q26; истории
19, 20; «Волны», Wave 4

Кто: агент. Глубина ревью — `medium`.

## Что происходит

- Card на Canvas — iframe со схемой `worfy-card` и мостом (`src/renderer/canvas/nodes/CardNode.tsx`,
  `src/renderer/canvas/card-bridge.ts`, ADR-0012).
- Одну Card и сейчас могут показывать несколько Node-ов (`docs/features/cards.md`, «Deleting»).
- Вид Schedules — `src/renderer/schedules/SchedulesView.tsx`.

## Что строить

1. Pinned Card — вкладка панели Project-а с живой Card, одна на Project. Тот же iframe с тем же мостом и теми же правами,
   что на Canvas. Node на Canvas не меняется.
2. Pin — в деталях Card-а (Results и Library); Unpin — на вкладке.
3. «+» в панели: Scheduled tasks (открывает вид Schedules) и Pin a Card.
4. Закреплённая Card — в папке данных Project-а; в репозиторий ничего не пишется.
5. Закрепить — запись: из окна Linked machine нельзя, отказ с причиной.

## Где в коде

- `src/renderer/project-panel/` — вкладка Pinned Card и «+» (новые файлы)
- `src/renderer/canvas/nodes/CardNode.tsx`, `src/renderer/canvas/card-bridge.ts`, `src/renderer/canvas/overlays/CardBridge.tsx`
- `src/main/layout/store.ts` или `src/main/projects/settings.ts` — где хранить закреплённую Card (выбор — в «Итог»)
- `src/renderer/schedules/SchedulesView.tsx`
- `test/unit/project-panel-pinned.test.tsx` (новый)

## Готово, когда

- [ ] Component test: Pin в деталях Card-а добавляет вкладку с живой Card; вторая Pin заменяет первую; Unpin убирает.
- [ ] Component test: Card во вкладке отвечает через тот же мост, что на Canvas; Node на Canvas не изменился.
- [ ] Component test: «+» → Scheduled tasks открывает вид Schedules; «+» → Pin a Card.
- [ ] Component test: окно Linked machine — закрепить нельзя, причина видна.
- [ ] Закреплённая Card переживает перезапуск и лежит в папке данных Project-а; в репозиторий ничего не записано (test).
- [ ] `pnpm lint`, `pnpm typecheck`, `pnpm test` — exit 0; `ci-ok` зелёный на head PR.
