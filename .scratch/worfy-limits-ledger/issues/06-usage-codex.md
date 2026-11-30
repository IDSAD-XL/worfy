# 06: Usage Codex

Type: task
Status: claimed 2026-11-30T09:03Z
Branch: worfy-limits-ledger/06
Blocked by: 01
Source: [spec.md](../spec.md), «Ticket-ы», 06; «Решения по реализации» («Codex», «Калибровка по текущему 7-дневному окну» —
Codex без оценки доли); «Решения по test-ам», Seam 2; «Риски» («Codex отдаёт неполные числа»); «Не в этом Epic-е»;
«Волны», Wave 2

Кто: агент. Глубина ревью — `medium`.

## Что происходит

- Вживую Codex шлёт `thread/tokenUsage/updated` (`src/main/vendors/codex/items.ts:259-267`), но worfy делает из него
  только событие `context`. В счётчиках хода есть `cachedInputTokens` и `cacheWriteInputTokens`
  (`src/main/vendors/codex/protocol/ts/v2/TokenUsageBreakdown.ts`).
- История Codex (`HistoryPart`, `src/main/vendors/history.ts:21-29`) отдаёт только список и транскрипт. Протокол умеет
  `account/usage/read` с `threadId` (`protocol/ts/v2/GetAccountTokenUsageParams.ts`), ответ — `ThreadUsage` с группами
  по модели (`ThreadUsageBreakdownGroup.ts`). worfy зовёт только `account/rateLimits/read`
  (`src/main/vendors/codex/limits.ts:122`).
- `costUsd` Codex всегда 0 (`src/main/vendors/codex/items.ts:386`).

## Что строить

- Живые счётчики: из `thread/tokenUsage/updated` — запись `UsageRecord` хода (Vendor `codex`, модель, `input`,
  `output`, `cacheRead` из `cachedInputTokens`, запись из `cacheWriteInputTokens`); событие `context` остаётся как есть.
- История: новый необязательный `usage(id)` у `HistoryPart`; у Codex — запрос `account/usage/read` с `threadId`, суммы
  по thread-у и по модели. Vendor без `usage` — без истории token-ов.
- Счётчик `null` в группе — «unknown», не ноль. `estimatedUsageCreditsMicros` не показывается.
- Оценки доли окна у Codex в этом Epic-е нет: только token-ы и доля чтения из cache.
- fake app-server отвечает на `account/usage/read` и шлёт `thread/tokenUsage/updated` со счётчиками.

## Где в коде

- `src/main/vendors/codex/items.ts` — `thread/tokenUsage/updated`
- `src/main/vendors/codex/history.ts` — `usage(id)` у `HistoryPart` Codex
- `src/main/vendors/history.ts` — необязательный `usage` у `HistoryPart`
- `test/fixtures/codex-app-server/fake-app-server.mjs` — ответ `account/usage/read`, счётчики хода
- `test/contract/codex-fake.test.ts`, `test/contract/codex-compat.test.ts` — рядом с ними новый contract test usage (имя — предложение)

## Test-ы

- Contract test: fake app-server шлёт `thread/tokenUsage/updated` — worfy отдаёт запись хода с cache-счётчиками;
  `account/usage/read` — суммы thread-а по модели; `null` в группе — «unknown».
- Сначала падающий test: красный на нынешнем коде, это пишется в «Итог».
- Без моделей и без сети (`WORFY_CODEX=fake`); настоящий binary Codex не запускается.

## Готово, когда

- [ ] Живой ход Codex даёт запись token-ов с cache-счётчиками (contract test).
  - evidence: test-run pass · `pnpm test test/contract/codex-usage.test.ts` exit 0 (red before the code: 4 of 5 failed) · mac - · cb05e8610
- [ ] `HistoryPart.usage(id)` Codex отдаёт суммы thread-а по модели через `account/usage/read`; `null` — «unknown».
  - evidence: test-run pass · `pnpm test test/contract/codex-usage.test.ts` exit 0 · mac - · cb05e8610
- [ ] fake app-server умеет оба сообщения.
  - evidence: test-run pass · `pnpm test test/contract/codex-usage.test.ts test/contract/codex-fake.test.ts test/contract/codex-compat.test.ts` exit 0 · mac - · cb05e8610
- [ ] `pnpm lint`, `pnpm typecheck`, `pnpm test` — exit 0; `ci-ok` зелёный на head PR.

## Итог

- **Живые счётчики.** `CodexItems` (`src/main/vendors/codex/items.ts`) на каждое `thread/tokenUsage/updated` хода,
  начатого при открытом worfy, отдаёт `onUsage` контекста запись `CodexUsageRecord` (`UsageRecord` Ticket-а 01 и
  `vendor: 'codex'`): счётчики последнего запроса `last` — `input` без cache, `output`, `cacheRead` из
  `cachedInputTokens`, `write5m` из `cacheWriteInputTokens`, `write1h` 0. Codex кладёт в `inputTokens` весь prompt
  (во всех живых записях `totalTokens` = `inputTokens` + `outputTokens`), поэтому `input` = `inputTokens` минус чтение
  и запись cache. Id — thread и его нарастающий `total.totalTokens`: повтор того же ответа даёт тот же id, и
  `mergeById` считает его один раз. Событие `context` осталось как было.
- **Повтор после resume не считается.** Сразу после `thread/resume` Codex заново шлёт usage прошлого хода
  (`test/fixtures/codex-messages/resume.jsonl:10`); у хода нет `turn/started` в этой Session, записи нет. Во всех
  остальных живых записях usage идёт внутри начатого хода.
- **Subagent-ы.** Usage чужого thread-а процесса (через `follow()`) — запись этого Subagent-а (`subagent` — его
  thread, `session` — thread Session); модель в его уведомлениях не названа, поэтому `model` пустая.
- **История.** `HistoryPart` получил необязательный `usage(id)` (`src/main/vendors/history.ts`). У Codex — запрос
  `account/usage/read` с `threadId`; группы суммируются по модели и по thread-у (`codexHistoryUsage`). Счётчик `null`
  делает каждую сумму, в которую входит, `null` («unknown»), не нулём; нет `threadUsage` — `null`; кредиты
  (`estimatedUsageCreditsMicros`) никуда не идут. Claude `usage` не получил.
- **Fake app-server.** Код fake-а не менялся: он играет любой шаг script-а. Новые script-ы — `usage-turn` (resume,
  повтор usage, два запроса с cache-счётчиками, ход Subagent-а), `usage-read` (группы с `null` и без модели),
  `usage-read-no-thread`. `codex-compat` знает ответ `account/usage/read` как исключение: живой прогон его не
  спрашивал.
- **Не подключено.** Запись Session-у никто не собирает: `onUsage` в `session.ts` подключит Ticket 07 (service учёта).
- **Красный test сначала.** `test/contract/codex-usage.test.ts` на старом коде — 4 из 5 красные (записей нет,
  `usage` нет); после — 5 из 5, exit 0.
- **Проверки.** `pnpm lint`, `pnpm typecheck` — exit 0; 43 файла test-ов Codex и `HistoryPart` (unit и contract) —
  exit 0; gate fast — exit 0, `[gate] green`.
