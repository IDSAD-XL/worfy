# 282 — Guard памяти знает Monitor, карточка разрешения показывает sandbox и домены

Type: task
Status: open
Blocked by: 256, 261
Source: PR #3245 (worfy-polish/256), «вне ticket-а», 2026-12-22

Кто: агент. Глубина review — `medium`.

## Что происходит

- Инструмент Monitor запускает команду shell из поля `command`, как Bash. Guard памяти (`src/main/agent/memory-guard.ts`)
  знает только Bash и PowerShell, и запись в папку памяти через Monitor он пропускает. Решение: судить Monitor с
  `command` так же, как Bash; Monitor с `ws` команды не несёт. Product guard и push guard — audit-2026-12-21/25.
- `src/renderer/session/PermissionCard.tsx` показывает команду, но не показывает, что она просит идти вне sandbox-а и
  какие домены ей открыть (`allowed_domains`). Человек разрешает больше, чем видит.

## Готово, когда

- [ ] Test: guard памяти судит Monitor с `command`, как Bash; Monitor с `ws` — без отказа.
- [ ] Test: карточка называет запрос вне sandbox-а и каждый домен; без этих полей вид прежний.
- [ ] Feature doc-ы guard-а и карточки называют это.
- [ ] CI PR-а зелёный.

## Где в коде

- `src/main/agent/memory-guard.ts`, общий модуль таблиц из 261
- `src/renderer/session/PermissionCard.tsx`
