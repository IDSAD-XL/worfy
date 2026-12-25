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
  - evidence: test-run pass · `node scripts/vitest-electron.mjs --repeats 9 test/contract/session-clear-carries.test.ts test/contract/browser-lifecycle.test.ts test/contract/terminal-snippet.test.ts test/unit/snippet-terminal.test.tsx` exit 0; without the fix the 6 tests of session-clear-carries are red, exit 1 · mac - · 57cb71fa4d607213e8a835b7146d8602b1eef65a
- [ ] Прежние test-ы Browser, Layout и терминалов зелёные, mutant-ы красные. `docs/features/browser.md`, `terminal.md`, `sessions.md` говорят то же, что код.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs` over the 88 test files of Browser, Layout, terminals, Sessions and Orchestrator: the 3 red ones exit 0 when run again alone, one of them after its key check was updated; 15 mutants red; the three pages read against the code · mac - · 57cb71fa4d607213e8a835b7146d8602b1eef65a
- [ ] CI PR-а зелёный.

## Где в коде

- `src/main/browser/live.ts`, `src/main/mcp/browser-server.ts`, `src/main/agent/node-sessions.ts`, `orchestrator.ts`, `src/main/terminal/snippets.ts`

## Итог

- **Оба пункта подтверждены.** `test/contract/session-clear-carries.test.ts` до исправления: 6 из 6 красные, у Session Node и у Orchestrator-а.
- **Browser-ы.** Там же, где переносится ручной Binding, `carryBrowsers` (`src/main/browser/carry.ts`) меняет `openedBy`, а `LiveBrowsers.nextConversation` — `controls`, `leftMidCall` и id вызовов, которые идут сейчас. `src/main/mcp/browser-server.ts` после ожидания спрашивает id Session ещё раз. `layout/store.ts` и `ipc/browser.ts` менять не пришлось: они сравнивают данные Node-ов, а те теперь верные.
- **Терминалы фрагментов** переходят к новой беседе вместе с процессом и выводом. Их блоков в новом чате нет, поэтому они стоят под чатом, «Terminals from before /clear», свёрнутые, со Stop и Close, и считаются в пяти.
- **Событие `renamed` не подошло.** У возобновлённой Session до первого ответа временный id, и после `/clear` первым сообщением в событии нет id прежней беседы. Его знает владелец Node, поэтому перенос вызывает он (`src/main/agent/next-conversation.ts`).

Кто ещё в `src/main` помнит id Session:

- Уже слышат `renamed`: `quit-grace.ts`, `notify.ts`, `agent/live-sessions.ts`, `agent/session-states.ts`, `agent/turn-cost.ts`, `asks/sources.ts`, `assistant/core/sources.ts`, `assistant/duties/rules.ts`, `assistant/summary/sessions.ts`, `schedules/run.ts`.
- Берут id из Node или у живой Session, хранить нечего: `agent/orchestrator-continue.ts`, `autopilot/run.ts`, `changes/targets.ts`, `mcp/canvas-server.ts`.
- `assistant/actions/limits-waits.ts`: сообщение `/clear` само кончает ожидание прежнего id. Пустая запись остаётся до выхода, вреда нет.
- `github/pr-review-agent.ts`: беседы, которая писала review, больше нет, её черновик становится «stopped». Это верно.
- `assistant/actions/closed-list.ts`: счёт «6 пробуждений Orchestrator-а в сутки» после `/clear` начинается заново. Не перенесено, вне ticket-а.
- `lastEditor` у Card (`mcp/canvas-server.ts`, `cards/ask.ts`): после `/clear` вопрос Card идёт Orchestrator-у. Не перенесено: новая беседа о Card не знает. Решить может владелец.
- `agent/client-events.ts` (текст, который Subagent пишет в эту минуту, для Linked machine): после `/clear` начатый блок остаётся под старым id. Прочитано в коде, не воспроизведено, вне ticket-а.
- Browser в Trash и в шагах ⌘Z хранит прежний `openedBy`. Возвращённый после `/clear`, он остаётся за старой беседой. Записано в `docs/features/browser.md`.

Вопрос владельцу: должен ли `lastEditor` у Card переходить к новой беседе? Рекомендация: нет.

Не проверено: настоящие Claude Code и Codex, e2e, Windows, вид новой полосы в окне в обеих темах. gate fast не запускался: полный run делает CI.
