# 507 — Карточка Allow говорит, почему Claude Code спрашивает

Type: task
Status: open
Blocked by: None — can start immediately
Source: жалоба тестера 2026-12-26 на частые карточки Allow; решение владельца 2026-12-27 («да»)

Кто: агент. Глубина review — `medium`.

## Что делаем

Claude Code передаёт в запрос разрешения причину (`decisionReason` в `canUseTool`), а карточка Allow в обычной Session её не показывает: человек не видит, почему команда не прошла сама. Карточка показывает причину одной строкой.

- Сырая причина переведена в понятные слова; незнакомая показана как есть, через `visible()`.
- На экране Linked machine текст причины маскируется, как и остальной запрос.
- Session на Codex: показать `reason` запроса, если он есть. Причины нет — строки нет.

## Готово, когда

- [ ] Test-ы: известная причина, незнакомая, с невидимыми символами, без причины; Codex; маскирование для Linked machine.
- [ ] Screenshot-ы карточки, светлая и тёмная тема, короткая и длинная причина, просмотрены до VERIFIED.
- [ ] Прежние test-ы тронутых модулей зелёные; страница `docs/features/` говорит то же, что код.
- [ ] CI PR-а зелёный.

## Где в коде

- `src/renderer/session/PermissionCard.tsx`, `src/main/agent/permissions.ts`, `src/main/vendors/codex/approvals.ts`, `src/shared/agent/events.ts`
