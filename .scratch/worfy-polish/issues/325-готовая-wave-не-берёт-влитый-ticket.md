# 325 — Готовая Wave не берёт влитый Ticket, чья отметка `done` ещё в пути

Type: task
Status: claimed 2026-12-23T06:17Z
Branch: worfy-polish/325
Blocked by: 317
Source: замечание implementer-а тикета 317, 2026-12-23; найдено чтением кода, не воспроизведено

Кто: агент. Глубина review — `low`.

## Что происходит

`land` вливает PR и кладёт `ticket done` в docs queue. До её flush Ticket в checkout-е прежний, а модель несёт `donePending`. Если
claim не попал в main, статус там — `open`. `readyWave` (`src/shared/workflow/waves.ts`) пропускает Ticket-ы в работе, но не этот:
он снова готов, и Autopilot может отдать влитую работу второму агенту. Для блокеров, для названных Ticket-ов и для очереди тот же
Ticket уже считается сделанным (`isDone`, тикет 317).

## Что делаем

- Сначала test: `open` и `blocked` с `donePending` не бывают ни в `ready`, ни в `waiting`, ни в `skipped`.
- Правило — `isDone`, второго не пишем. Файлы такого Ticket-а никого не держат.
- Проверить остальных, кто решает «Ticket свободен» по `state === 'open'`: `src/shared/workflow/epic-overview.ts`, `resumedTickets` в
  `src/shared/actions/render-template.ts`, готовая Wave на рамке Epic-а. Где правило другое — поправить или сказать в «Итоге», почему нет.

## Готово, когда

- [ ] Test-ы на `open`, `blocked` и `none` с `donePending`; Wave из одного такого Ticket-а пуста, и очередь идёт дальше.
- [ ] Остальные места проверены, ответ по каждому — в «Итоге».
- [ ] Страницы в `docs/features/` обновлены. Mutant-ы красные.
- [ ] CI PR-а зелёный.

## Где в коде

- `src/shared/workflow/waves.ts` — `readyWave`, `isDone`
- `src/shared/workflow/epic-overview.ts`
