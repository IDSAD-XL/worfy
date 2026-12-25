# 439 — После `/clear` Session сохраняет свои Browser-ы и терминалы фрагментов

Type: task
Status: claimed 2026-12-25T05:10Z
Branch: worfy-polish/439
Blocked by: —
Source: глубокий review терминала, MCP и Browser, 2026-12-25 (первый пункт нашли Opus и Fable независимо); показано чтением кода на ee1f15a52, test-ов ещё нет

Кто: агент. Глубина review — `medium`.

## Что происходит и что делаем

Сначала покажи каждый пункт красным test-ом. Если пункт не подтвердился, исправления не делай и напиши почему.

1. Session открыла Browser или ведёт Browser человека, человек пишет `/clear`. Следующий вызов отвечает «was opened by another Session» или «Another Session drives this Browser now», «Claude is driving» не кончается, а при Hide, Remove и архиве Node Browser остаётся на Canvas с живой страницей. `/clear` даёт новый id (`src/main/agent/session.ts:1577-1589`), Node его получает (`node-sessions.ts:927-932`, `orchestrator.ts:1002-1007`), а `openedBy` (`src/main/mcp/browser-server.ts:322`, `:475`) и `controls` с `leftMidCall` (`src/main/browser/live.ts`) хранят старый. Переносить их там же, где переносится ручной Binding (tickets 422, 423). Orchestrator тоже. Проверь `src/main/layout/store.ts:325-332`, `:504` и `src/main/ipc/browser.ts:160`.
2. Терминал, запущенный кнопкой Run у блока кода, после `/clear` остаётся без экрана, процесс работает и держит порт (`src/main/terminal/snippets.ts:53`, `:66-73`). Он переходит к новому id и виден там, где человек может его закрыть.
3. Посмотри, кто ещё в `src/main` помнит id Session и не слышит `renamed` с `newConversation`. Каждое место назови в отчёте: перенесено, или почему не нужно.

`src/main/agent/session.ts` правит ticket 427: событие `renamed` не меняй, слушай его.

## Готово, когда

- [ ] Test-ы на пункты 1 и 2, красные без исправления; также два `/clear` подряд, `/clear` посреди вызова Browser, resume старой беседы в другой Node.
- [ ] Прежние test-ы Browser, Layout и терминалов зелёные, mutant-ы красные. `docs/features/browser.md`, `terminal.md`, `sessions.md` говорят то же, что код.
- [ ] CI PR-а зелёный.

## Где в коде

- `src/main/browser/live.ts`, `src/main/mcp/browser-server.ts`, `src/main/agent/node-sessions.ts`, `orchestrator.ts`, `src/main/terminal/snippets.ts`
