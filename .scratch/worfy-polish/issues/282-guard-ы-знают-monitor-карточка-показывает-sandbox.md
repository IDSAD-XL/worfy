# 282 — Карточка разрешения показывает запрос вне sandbox-а и домены

Type: task
Status: done 2026-12-22T15:56Z
PR: #3280
Branch: worfy-polish/282
Blocked by: 256, 266
Source: PR #3245 (worfy-polish/256), «вне ticket-а», 2026-12-22

Кто: агент. Глубина review — `medium`.

Guard-ы (Product, push, памяти) судят Monitor с audit-2026-12-21/25 (PR #3256); здесь осталась только карточка.

## Что происходит

- `src/renderer/session/PermissionCard.tsx` показывает команду, но не показывает, что она просит идти вне sandbox-а и
  какие домены ей открыть (`allowed_domains`). Человек разрешает больше, чем видит.

## Готово, когда

- [ ] Test: карточка называет запрос вне sandbox-а и каждый домен; без этих полей вид прежний.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/permission-card.test.tsx test/unit/codex-items.test.ts --repeats 9` exit 0 · mac - · b23eaabfc99f4f9de5fd9b258176084f7d4ef379
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/permission-card.test.tsx test/unit/codex-items.test.ts --repeats 9` exit 0 · mac - · 1b8d90b0bd33efd14f276e3b6f89f4aaffb313f9
- [ ] Feature doc карточки называет это.
  - evidence: commit pass · worfy-polish/282: the permission card says a call asks to run outside the sandbox and which domains it asks to open · - - · b23eaabfc99f4f9de5fd9b258176084f7d4ef379
- [ ] CI PR-а зелёный.
  - evidence: review pass · PR #3272 · - - · e6c03d7c7db88e1bfa44df7328fe97c155cee6ad

## Где в коде

- `src/renderer/session/PermissionCard.tsx`

## Итог

- Под командой Bash, PowerShell и Monitor карточка пишет `Asks to run outside the sandbox`, когда в запросе есть
  `dangerouslyDisableSandbox`, и `Asks the sandbox to open: <домены>` со всеми записями `allowed_domains`
  (`src/renderer/session/PermissionCard.tsx`, `accessNotes`). Без этих полей, при `false` и при пустом списке вид прежний.
- Значение незнакомой формы (`'true'`, строка вместо списка) не молчит: карточка показывает его. `allowed_domains` у
  WebSearch — фильтр результатов, там строки нет.
- Поля взяты из типов SDK (`BashInput`, `MonitorInput` в `sdk-tools.d.ts`). По этим типам `allowed_domains` действует
  только в Auto mode, поэтому карточка пишет «просит открыть», а не «откроет».
- Вид ввода выбирает инструмент: командой показаны Bash, PowerShell, Monitor и `commandExecution` Codex, любой другой —
  инструмент MCP-сервера с полями `command` и `cwd` тоже — целиком как JSON. Под командой есть строка о работе в фоне
  (`Runs in the background`) и строка на каждое поле, которого worfy не знает; предел времени не назван, он ничего не
  разрешает.
- Скрытые символы в доменах видны как `\uXXXX`. Страница: `docs/features/sessions.md`, раздел Permissions.
- gate fast не запускался: полный набор test-ов гоняет CI.
