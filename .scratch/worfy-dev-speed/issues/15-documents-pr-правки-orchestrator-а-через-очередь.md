# 15: Documents PR — правки документов Orchestrator-а идут через очередь `land`, сброс не на каждый Ticket

Type: task
Status: open
Blocked by: —
Source: [Ticket 10](10-повторный-замер.md), «Итог», метрика «Доля documents PR среди merged PR» (49.7 % при цели ≤ 20 %;
0.99 documents PR на merged PR с кодом); [spec.md](../spec.md), «Цель и числа»; решение владельца 2026-11-29, 5

Кто: агент. Глубина review — `medium`. Платформенный PR (скрипт Harness): Windows verdict до merge (ADR-0056).

## Что сделать

Очередь отметок `done` (Ticket 04) работает, но documents PR почти столько же, сколько PR с кодом. По `git log
--first-parent` окна Ticket-а 10 (2026-11-30 … 12-07): 170 из 363 merge-ей — заголовки `docs`; из них 101 — documents PR
очереди («mark the tickets of #N done»), и 66 из этих 101 несут один PR с кодом; остальные 69 — правки самого
Orchestrator-а вне очереди: новые Ticket-ы и spec-и, 22 правки «Где в коде» и повторные `block`, черновики Product
Session. Очередь сбрасывается в конце каждой Wave и перед расчётом следующей (skill `epic-wave`), а `land --watch` —
когда старшей записи 60 min (`LAND_DOCS_AGE_S`); две трети сбросов окна несли один PR.

1. **Правки Orchestrator-а — в очередь.** Команда `land` (например `--docs-add <paths>` с причиной), которая кладёт
   изменённые файлы корня тикетов (`.scratch/`) в ту же очередь, что и отметки `done`; следующий сброс несёт их одним
   PR. Правка, которая нужна до следующего merge (trail Ticket-а перед claim, `block` для epic-status), — с
   `--docs now`, как сейчас; правило — в skill `epic-wave`.
2. **Сброс реже.** Сброс в конце Wave — только если в очереди есть запись старше `LAND_DOCS_AGE_S` или Wave последняя в
   Epic-е; `LAND_DOCS_AGE_S` — по замеру (сколько documents PR дал бы порог 1, 2, 4 h на merge-ах окна); `epic-status`
   по-прежнему показывает `merged (done pending #N)`.
3. Шапка `harness/bin/land`; skill `epic-wave`, разделы 1, 4 и 5; feature page об очереди, если она называет сброс.

## Где в коде

- `harness/bin/land` (очередь documents, `--docs-flush`, `LAND_DOCS_AGE_S`)
- `harness/bin/tests/land-docs-queue.test.sh`, `harness/bin/tests/land-docs-hold.test.sh`
- `harness/skills/epic-wave/SKILL.md`
- `docs/features/gate-and-github.md`

## Готово, когда

- [ ] `land-docs-queue.test.sh`: файлы `--docs-add` уходят в очередь и в один documents PR со следующим сбросом; файл вне
      корня тикетов — отказ с причиной; сброс в конце Wave без старой записи не открывает PR — красный до правки, exit 0
      после.
- [ ] Замер порога п. 2 по merge-ам окна Ticket-а 10 — таблица в «Итог».
- [ ] Через 7 дней после merge `node scripts/dev-speed.mjs` за неделю: доля documents PR среди merged PR — число (цель
      ≤ 20 %).
- [ ] Shell test-ы Harness — exit 0; `pnpm lint`, `pnpm typecheck`, `pnpm test` — exit 0; `ci-ok` зелёный на head PR,
      включая Windows verdict.

## Итог
