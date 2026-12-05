# 07 — Разбивка контекста в событии `context`: части по токенам из того же ответа `getContextUsage`

Type: task
Status: done 2026-12-04T19:28Z
PR: #2609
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
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/claude-events.test.ts test/unit/codex-items.test.ts test/contract/agent-context-usage.test.ts` exit 0 · mac - · da65449358ba7808d7ff12c73ea0ef1630c7cba5
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/claude-events.test.ts test/unit/codex-items.test.ts test/contract/agent-context-usage.test.ts` exit 0 · mac - · e54bd1a77
  - evidence: review pass · PR #2609 · - - · ea71572ec58b071a875c9af8a84dd18e766104f3
- [ ] Число вызовов `getContextUsage` не выросло: contract test считает вызовы на ответ и на compaction, `detail` —
      `'summary'`.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/agent-context-usage.test.ts` exit 0 · mac - · 4ee1fd024036ffd8ba78f596b51f86a71f6e71c9
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/agent-context-usage.test.ts` exit 0 · mac - · da65449358ba7808d7ff12c73ea0ef1630c7cba5
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/agent-context-usage.test.ts` exit 0 · mac - · e54bd1a77
  - evidence: review pass · PR #2609 · - - · ea71572ec58b071a875c9af8a84dd18e766104f3
- [ ] `pnpm lint`, `pnpm typecheck`, `pnpm test` — exit 0; `ci-ok` зелёный на head PR.
  - evidence: test-run pass · `pnpm lint` exit 0, `pnpm typecheck` exit 0, 122 unit and contract test files of the touched modules exit 0 (no gate fast by brief) · mac - · 4ee1fd024036ffd8ba78f596b51f86a71f6e71c9
  - evidence: test-run pass · `pnpm lint` exit 0, `pnpm typecheck` exit 0, 122 unit and contract test files of the touched modules exit 0 (no gate fast by brief) · mac - · da65449358ba7808d7ff12c73ea0ef1630c7cba5
  - evidence: test-run pass · `pnpm lint` exit 0, `pnpm typecheck` exit 0, touched test files exit 0 (no gate fast by brief) · mac - · e54bd1a77
  - evidence: ci-check pass · https://github.com/IDSAD-XL/worfy/actions/runs/47396128349/job/145272622995 · ci - · ea71572ec58b071a875c9af8a84dd18e766104f3

## Итог

Событие `context` получило поле `breakdown` (`src/shared/agent/events.ts`, `contextBreakdownSchema`): список частей
окна `parts` и свободное место `freeTokens`. У части есть ключ `part`, имя от Claude Code, токены и до пяти самых
больших элементов. Порог autocompact остаётся в прежнем поле `autoCompactThreshold`. Разбор — `contextBreakdownOf` в
`src/shared/vendors/claude/events.ts`, из того же ответа `getContextUsage({ detail: 'summary' })`. Вызов в
`src/main/vendors/claude/session.ts` и Codex (`src/main/vendors/codex/items.ts`) не менялись.

Решено по ходу, где Ticket молчит:

- **Нет разбивки — нет поля.** `breakdown` необязательное, а не `null`. Ответ без `categories`, с пустым списком или в
  незнакомой форме даёт пять прежних чисел без поля. Codex поле не заполняет, и его код не менялся.
- **Часть узнаётся по `id` категории** (`categories[].id` SDK, «stable where the English name is not»). Значения
  `id` семи частей совпадают с ключами `CONTEXT_PARTS`. Остальные `id` SDK — `mcp_instructions`, отложенные tool-ы,
  запасы, свободное место — дают часть `other`. Например, строка `used` «MCP server instructions»
  (`mcp_instructions`) становится `other` со своим именем, после семи известных.
- **Имя — только запасной путь.** Его сравнивают без учёта регистра с семью именами `/context`, когда `id` нет
  (старый CLI) или `id` незнаком worfy: SDK велит считать незнакомое значение отсутствующим. Незнакомое имя без
  `id` — тоже `other`.
- **Порядок частей постоянный:** Messages, System tools, Memory files, MCP tools, System prompt, Skills, Custom agents,
  затем `other` (`CONTEXT_PARTS`). Порядок задаёт этот список, а не размер: так Ticket 08 привяжет цвет к части.
- **Частями считаются только строки `used`.** Строка `free` даёт `freeTokens` (`null`, если её нет). Запас autocompact
  (`buffer`) и отложенные tool-ы (`deferred`) — не части: они не заняты.
- **Элементы внутри части**, до пяти самых больших (`CONTEXT_ITEMS_LIMIT`), элементы с нулём токенов отброшены:
  - Messages — виды сообщений из `messageBreakdown` (Tool calls, Tool results, Attachments, Assistant messages,
    User messages, Redirected context, Unattributed);
  - System tools — `systemTools`;
  - Memory files — путь файла;
  - MCP tools — server-ы с суммой токенов своих загруженных tool-ов и до пяти их tool-ов; tool с `isLoaded: false`
    не в окне и не считается;
  - System prompt — `systemPromptSections`;
  - Skills — `skillFrontmatter`;
  - Custom agents — `agentType`.
- **`sameContextUsage` сравнивает и разбивку.** Событие с теми же пятью числами, но другой разбивкой уходит снова.
  Одинаковые ответы, как и раньше, не повторяются.
