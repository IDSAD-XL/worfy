# 469 — Путь Ticket-а, прочитанный при сбое GitHub, читается снова

Type: task
Status: claimed 2026-12-25T19:21Z
Branch: worfy-polish/469
Blocked by: None
Source: остатки ticket-ов 456 и 460, 2026-12-25, перечитаны в коде 053d5a4f8; test-а ещё нет

Кто: агент. Глубина review — `low`.

## Что происходит и что делаем

GitHub не ответил, когда worfy читал путь Ticket-а в Done. Путь собран без PR, CI и возвратов, под ним стоит «GitHub did not answer: …». GitHub давно отвечает, но у этого Ticket-а и в Returns его Epic-а неполные числа остаются до перезапуска worfy.

Сначала покажи каждый пункт красным test-ом. Если пункт не подтвердился, исправления не делай и напиши почему.

1. **Сбой хранится как готовый ответ.** `src/main/flight-recorder/ticket-path-reader.ts:488` кладёт отказ GitHub в `problems`, а состояние остаётся `read`. `stale()` (`:412-415`) считает устаревшим только `failed`, а poll (`:375-383`) читает только Ticket-ы в работе. Путь, у которого не ответил источник, читать снова, когда его спросили и прошло `POLL_INTERVAL_MS`, как у `failed`.
2. **Постоянные причины не перечитывать.** «Project over several repositories» и «the Tickets root is not in a git repository» (`:54-59`) сами не пройдут, как и источники, которых больше нет (`LOST_SOURCE_LABELS`). Разделить причины в данных, а не по тексту.
3. **Returns Epic-а.** `readEpic` (`:239-250`) берёт сохранённый путь как готовый: после исправления пункта 1 он перечитывает только Ticket-ы со сбоем. Предел обращений к gh тот же, 1 + N на N Ticket-ов. Старый путь остаётся на экране, пока идёт чтение.
4. **Retry.** `src/renderer/pipeline/TicketPath.tsx:152-188`: ни у «The path was not read», ни у списка причин нет кнопки. Добавить Retry у причин, которые могут пройти. На Linked machine и на экране read-only это чтение, поэтому кнопка работает и там.

## Готово, когда

- [ ] Test-ы на каждый пункт, красные без исправления: отказ gh, потом ответ; Ticket в Done и Ticket в работе; отказ Profile; число вызовов gh при постоянной причине не растёт.
- [ ] Прежние test-ы пути и Returns зелёные, mutant-ы красные. `docs/features/workflow.md` и `docs/features/epic-overview.md` говорят то же, что код.
- [ ] CI PR-а зелёный.

## Где в коде

- `src/main/flight-recorder/ticket-path-reader.ts`, `src/main/ipc/ticket-path.ts`, `src/shared/ipc/ticket-path.ts`, `src/renderer/pipeline/TicketPath.tsx`
- `test/contract/ticket-path-reader.test.ts`, `test/unit/ticket-path-popover.test.tsx`
