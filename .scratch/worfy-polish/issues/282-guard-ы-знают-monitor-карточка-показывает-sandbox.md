# 282 — Guard-ы знают Monitor, карточка разрешения показывает sandbox и домены

Type: task
Status: open
Blocked by: 256, 261
Source: PR #3245 (worfy-polish/256), «вне ticket-а», 2026-12-22

Кто: агент. Глубина review — `medium`.

## Что происходит

- Инструмент Monitor запускает команду shell из поля `command`, как Bash. Guard Product Session
  (`src/main/agent/product-guard.ts`) и guard памяти (`src/main/agent/memory-guard.ts`) знают только Bash и PowerShell:
  `git commit` через Monitor они пропускают. Решение: судить Monitor с `command` так же, как Bash; Monitor с `ws` команды
  не несёт, его эти guard-ы не трогают. Это защита от оплошности агента, не от взлома.
- `src/renderer/session/PermissionCard.tsx` показывает команду, но не показывает, что она просит идти вне sandbox-а и
  какие домены ей открыть (`allowed_domains`). Человек разрешает больше, чем видит.

## Готово, когда

- [ ] Test: Product Session, Monitor с `git commit` — отказ, как у Bash; Monitor с `ws` — без отказа.
- [ ] Test: guard памяти судит Monitor с `command`, как Bash.
- [ ] Test: карточка называет запрос вне sandbox-а и каждый домен; без этих полей вид прежний.
- [ ] Feature doc-ы обоих guard-ов и карточки называют это.
- [ ] CI PR-а зелёный.

## Где в коде

- `src/main/agent/product-guard.ts`, `src/main/agent/memory-guard.ts`, общий модуль таблиц из 261
- `src/renderer/session/PermissionCard.tsx`
