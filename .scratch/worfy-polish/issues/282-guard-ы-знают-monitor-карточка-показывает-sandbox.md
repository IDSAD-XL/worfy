# 282 — Карточка разрешения показывает запрос вне sandbox-а и домены

Type: task
Status: open
Blocked by: 256, 266
Source: PR #3245 (worfy-polish/256), «вне ticket-а», 2026-12-22

Кто: агент. Глубина review — `medium`.

Guard-ы (Product, push, памяти) судят Monitor с audit-2026-12-21/25 (PR #3256); здесь осталась только карточка.

## Что происходит

- `src/renderer/session/PermissionCard.tsx` показывает команду, но не показывает, что она просит идти вне sandbox-а и
  какие домены ей открыть (`allowed_domains`). Человек разрешает больше, чем видит.

## Готово, когда

- [ ] Test: карточка называет запрос вне sandbox-а и каждый домен; без этих полей вид прежний.
- [ ] Feature doc карточки называет это.
- [ ] CI PR-а зелёный.

## Где в коде

- `src/renderer/session/PermissionCard.tsx`
