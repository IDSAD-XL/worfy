# 04: Потери cache

Type: task
Status: done 2026-11-30T09:49Z
PR: #2427
Branch: worfy-limits-ledger/04
Blocked by: 01
Source: [spec.md](../spec.md), «Ticket-ы», 04; «Решения по реализации» («Чистые модули», `cache-loss.ts`); «Решения по
test-ам», Seam 1; «Не в этом Epic-е» (Epic 2); «Волны», Wave 2; [critic 2026-11-28](../../../docs/product/critic/worfy-limits-ledger-2026-11-28.md),
возражение 2 — причина «after a Limits wait» решает, открывать ли Epic 2

Кто: агент. Глубина ревью — `medium`.

## Что происходит

- `scripts/agent-cost.mjs --idle` считает перезаписи после простоя (`:476`, `:573`), но не называет причину потери и
  не видит потерь после смены модели, compaction и ожидания Limits.
- Продолжение после ожидания Limits идёт в ту же Session тремя путями: Run Autopilot-а
  (`src/main/autopilot/limits-wait.ts:37-43`), Auto-continue (`src/main/agent/orchestrator-continue.ts`), закрытый список
  Assistant-а (`src/main/assistant/actions/limits-waits.ts:1-9`). Журналы Autopilot-а этого Mac ни разу не записали
  `limits-hit` (critic 2026-11-28, возражение 2), поэтому одного журнала мало: отказ виден и в транскрипте, как ответ
  `<synthetic>` с текстом отказа.

## Что строить

- `src/shared/usage/cache-loss.ts` — чистый модуль: последовательность `UsageRecord` одного разговора → потери.
- Потеря — не первый ответ разговора, который записал больше половины своего контекста (правило из Ticket-а 01).
- Причина — первая подходящая по порядку:
  1. compaction — отметка `compacted`;
  2. смена модели — у прошлого ответа другая `model`;
  3. ожидание Limits — между прошлым ответом и этим есть ответ с `limitsRefused`, или пауза покрывает строки
     `limits-hit` и `resumed` журнала Run-а (`src/shared/autopilot/journal.ts:649-651`);
  4. пауза дольше жизни cache — 5 min или 1 h, по тому, куда писал прошлый ответ;
  5. смена списка tools — только живая Session worfy, по событию `mcp` (`src/shared/agent/events.ts:147`);
  6. иначе — «unknown».
- Цена потери — записанные token-ы × (вес записи − вес чтения).
- Оценка перечитывания для строк перед действием (Ticket 11): контекст × вес записи против контекста × вес чтения, и
  оценка нового старта по контексту первого ответа новой Session.

## Где в коде

- `src/shared/usage/cache-loss.ts` (новый, имя — предложение)
- `test/unit/usage-cache-loss.test.ts` (новый, имя — предложение)
- Только чтение: `src/shared/autopilot/journal.ts` (строки `limits-hit`, `resumed`), `src/shared/agent/events.ts`
  (`mcp`)

## Test-ы

- Unit test-ы: fixture на каждую причину и на «unknown»; порядок причин (compaction после смены модели — compaction);
  ожидание Limits узнаётся по `limitsRefused` без журнала и по журналу без `limitsRefused`; цена потери; первый ответ
  разговора — не потеря; оценка перечитывания и нового старта.
- Сначала падающий test: красный до модуля, это пишется в «Итог».
- Без моделей и без сети.

## Готово, когда

- [ ] `cache-loss.ts` находит потери, называет причину по порядку и считает цену (unit test на каждую причину).
  - evidence: test-run pass · `pnpm test test/unit/usage-cache-loss.test.ts` exit 0 · mac - · b8ab26b362fc3b8e72c1f01a1bb92f185f5ee063
  - evidence: review pass · PR #2427 · - - · 56548b95ab4822b3d19b57cca7b757b9975e89a7
- [ ] Ожидание Limits узнаётся и по транскрипту (`limitsRefused`), и по журналу Run-а.
  - evidence: test-run pass · `pnpm test test/unit/usage-cache-loss.test.ts` exit 0 · mac - · b8ab26b362fc3b8e72c1f01a1bb92f185f5ee063
  - evidence: review pass · PR #2427 · - - · 56548b95ab4822b3d19b57cca7b757b9975e89a7
- [ ] Оценка перечитывания и нового старта для строк перед действием (unit test-ы).
  - evidence: test-run pass · `pnpm test test/unit/usage-cache-loss.test.ts` exit 0 · mac - · b8ab26b362fc3b8e72c1f01a1bb92f185f5ee063
  - evidence: review pass · PR #2427 · - - · 56548b95ab4822b3d19b57cca7b757b9975e89a7
- [ ] `pnpm lint`, `pnpm typecheck`, `pnpm test` — exit 0; `ci-ok` зелёный на head PR.
  - evidence: gate pass · `gate fast` exit 0 · mac - · b8ab26b362fc3b8e72c1f01a1bb92f185f5ee063
  - evidence: ci-check pass · https://github.com/IDSAD-XL/worfy/actions/runs/46389671154/job/141753776593 · ci - · 56548b95ab4822b3d19b57cca7b757b9975e89a7

## Итог

- **Модуль.** `src/shared/usage/cache-loss.ts` — чистый модуль над `UsageRecord` из `src/shared/usage/response.mjs`
  (Ticket 01): правило перезаписи `isRewrite`, цены `pricesOf` и `scaleOf` взяты оттуда, своей копии нет.
- **Потери.** `cacheLosses(records, { journal, toolsChanged })` читает ответы одного разговора по времени; первый ответ
  — не потеря; отказ Limits (`limitsRefused`) — ни потеря, ни «прошлый ответ», только отметка ожидания. Причина — первая
  по порядку: `compaction`, `model-switch`, `limits-wait` (отказ между ответами или пара `limits-hit` → `resumed`
  журнала внутри паузы), `idle` (пауза дольше жизни cache), `tools-changed`, `unknown`. Цена — `lossCostOf`:
  `write5m × (вес 5m − вес чтения) + write1h × (вес 1h − вес чтения)`, в долларах API, ×2 для `fast`.
- **Жизнь cache.** `lifetimeOf`: 1 h, только когда ответ писал в 1-часовой cache и ничего в 5-минутный; иначе 5 min (хвост
  разговора в 5m уходит первым). Берётся у последнего ответа, который что-то записал: ответ без записи жизни не говорит.
- **Смена tools.** `toolsChangesOf(events)` из событий `mcp` даёт времена, когда сменились подключённые серверы или число
  их tools; первый список — старт, не смена; `servers: null` пропускается.
- **Оценки для строк перед действием (Ticket 11).** `rereadEstimate({ context, model, lifetime, fast, current })` —
  контекст × вес записи новой модели против контекста × вес чтения текущей; `newStartEstimate(records)` — контекст
  первого ответа новой Session и его вес.
- **Красный test сначала.** `test/unit/usage-cache-loss.test.ts` до модуля — exit 1 (модуль не найден); после — 25
  test-ов, exit 0.
