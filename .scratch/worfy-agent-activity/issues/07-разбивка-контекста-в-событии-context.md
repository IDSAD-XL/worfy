# 07 — Разбивка контекста в событии `context`: части по токенам из того же ответа `getContextUsage`

Type: task
Status: claimed 2026-12-04T17:53Z
Branch: worfy-agent-activity/07
Blocked by: —
Source: [spec.md](../spec.md), «Ticket-ы», 7; «Решение», пункт 4; «Решено советником» («Context Map» — данные из того
же вызова); «Решения по реализации» («Событие `context`»); «Решения по test-ам», Seam 2; истории 14, 15, 16, 17, 18,
22; «Не в этом Epic-е» (Context Map во время хода, разбивка у Codex); «Волны», Wave 1; [записка для
Orchestrator-а](../../../docs/product/affectui/для-orchestrator-а-worfy-agent-activity.md), «Разбивка контекста»

Кто: агент. Глубина ревью — `medium`.

## Что происходит

- `contextUsageOf` берёт из ответа SDK пять чисел (`src/shared/vendors/claude/events.ts`). Разбивку по частям SDK
  отдаёт, но worfy её отбрасывает.
- Запрос идёт с `detail: 'summary'` (`src/main/vendors/claude/session.ts`, вызов `getContextUsage`) после каждого ответа
  и каждой compaction. Этот режим не обращается к token-count API.
- У Codex адаптер получает только итог (`contextUsageOf` в `src/main/vendors/codex/items.ts`).

## Что строить

1. Событие `context` получает разбивку: части (Messages, System tools, Memory files, MCP tools, System prompt, Skills,
   Custom agents) с токенами и внутри них самые большие элементы — memory files, MCP servers и tools, skills, сообщения
   по видам; свободное место и порог autocompact. Это одно поле в схеме события и в разборе ответа SDK.
2. Данные — из того же вызова `getContextUsage` с `detail: 'summary'`. Новых вызовов нет; обновления во время хода
   нет.
3. У Codex событие не меняется: разбивки нет.
4. Если ответ SDK без разбивки — поле пустое, пять прежних чисел работают как сейчас.

## Где в коде

- `src/shared/agent/events.ts` — схема `contextUsageSchema`, тип `ContextUsage`
- `src/shared/vendors/claude/events.ts` — `contextUsageOf`
- `src/main/vendors/claude/session.ts` — вызов `getContextUsage`
- `src/main/vendors/codex/items.ts` — `contextUsageOf` Codex, без изменений
- `test/unit/claude-events.test.ts`, `test/unit/codex-items.test.ts`, `test/contract/agent-context-usage.test.ts` —
  test-ы разбора и события

## Готово, когда

- [ ] Unit test-ы разбора ответа SDK: с разбивкой (части и самые большие элементы), без разбивки (пять чисел как
      раньше), ответ Codex (разбивки нет).
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/claude-events.test.ts test/unit/codex-items.test.ts test/contract/agent-context-usage.test.ts` exit 0 · mac - · 4ee1fd024036ffd8ba78f596b51f86a71f6e71c9
- [ ] Число вызовов `getContextUsage` не выросло: contract test считает вызовы на ответ и на compaction, `detail` —
      `'summary'`.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/agent-context-usage.test.ts` exit 0 · mac - · 4ee1fd024036ffd8ba78f596b51f86a71f6e71c9
- [ ] `pnpm lint`, `pnpm typecheck`, `pnpm test` — exit 0; `ci-ok` зелёный на head PR.
  - evidence: test-run pass · `pnpm lint` exit 0, `pnpm typecheck` exit 0, 122 unit and contract test files of the touched modules exit 0 (no gate fast by brief) · mac - · 4ee1fd024036ffd8ba78f596b51f86a71f6e71c9
