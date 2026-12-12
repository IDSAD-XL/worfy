# 01: «Accounts» и «On in» у Integration — модель, модуль «какие Integration-ы получает Session», Autopilot, экраны

Type: task
Status: blocked 2026-12-08T21:09Z
Blocked reason: ждёт приёмки worfy-integrations владельцем (worfy-integrations/11) и merge worfy-accounts/03 (модель Vendor account); когда оба есть — снять blocked
Blocked by: —
Source: [spec.md](../spec.md), «Ticket-ы», 1; «Решения владельца», 2; «Решения советника без владельца», 1–3, 7;
«Решения по реализации» («Модель», «Интерфейс»); «Решения по test-ам», Seam 1; истории 1, 3–6, 10, 13, 16; «Риски»
(«Integration во всех Project-ах приносит лишние tools», «Accounts: All по умолчанию»); «Волны», Wave 1;
[заметка для Orchestrator-а](../../../docs/product/project-accounts/для-orchestrator-а-три-epic-а.md), «Связи с другими
Epic-ами» и «ADR и Amendment-ы»

Кто: агент. Глубина review — `medium`.

## Что происходит

- Integration — список на Machine (ADR-0111, п. 2; `src/main/integrations/store.ts`, тип —
  `src/shared/integrations/types.ts`), включается по одному Project-у записью `{ id, enabled, tools, autopilot }` в его
  настройках (`src/main/projects/settings.ts`).
- Session Claude получает Integration-ы Project-а через `projectIntegrationsResolver`
  (`src/main/vendors/claude/query.ts:118`) в `mcpServers` (`src/main/vendors/claude/options.ts:1018`); Codex — через
  `src/main/vendors/codex/mcp.ts`. Autopilot — только с галочкой Autopilot в Project-е (ADR-0111, п. 7).
- Привязать Integration к Vendor account нельзя: модель Vendor account — `worfy-accounts/03`.
- `worfy-connector-catalogue/03` меняет те же экраны Integrations: если Wave-ы двух Epic-ов совпадут по времени, не
  держать эти два Ticket-а в одно время.

## Что строить

1. **Два поля Integration**: «Accounts» — по Vendor-у (строка Claude и строка Codex) All (по умолчанию) или список id
   Vendor account; «On in» — `projects` (как сейчас) или `all`.
2. **Запись Project-а** остаётся. При «On in: all» Project без записи получает Integration включённой, tools All,
   Autopilot выключен; запись с `enabled: false` выключает её в этом Project-е.
3. **Один модуль** отвечает, какие Integration-ы получает Session Project-а P под Vendor account A: включена в P (своей
   записью или «On in: all» без выключения) и разрешена A. Для Autopilot — ещё галочка Autopilot в P. Все места, где
   Session Claude, Session Codex и Autopilot получают Integration-ы, спрашивают этот модуль.
4. **«Accounts» сильнее «On in»** и включения в Project-е: во вкладке Integrations Project-а строка говорит «Off: not
   allowed for "Personal"».
5. **Экраны**: Settings → Integrations — «Accounts» (строка на Vendor) и «On in»; вкладка Integrations Project-а —
   глобальные Integration-ы с выключателем «Off here» и причиной выключения. Подсказка у «Accounts», когда на Machine
   два аккаунта и больше.
6. **Linked machine** с Full access меняет «On in» и «Accounts»; добавлять и входить — только на Machine Project-а.
7. ADR: этот Ticket ADR не пишет (дополнение к ADR-0111 — Ticket 04). Читать ADR-0111 и ADR-0021: довод о цене tools в
   каждом ходе касается «On in: all».

## Где в коде

- `src/shared/integrations/types.ts`, `src/main/integrations/store.ts` — поля «Accounts» и «On in»
- `src/main/integrations/` — новый модуль «какие Integration-ы получает Session» (имя — предложение агента)
- `src/main/vendors/claude/query.ts` (`projectIntegrationsResolver`, `:118`), `src/main/vendors/claude/options.ts`,
  `src/main/vendors/codex/mcp.ts` — через модуль
- `src/main/projects/settings.ts` — запись Project-а при «On in: all»
- `src/main/ipc/integrations.ts`, `src/shared/ipc/integrations.ts` — каналы полей
- `src/renderer/integrations/IntegrationsSection.tsx`, `src/renderer/integrations/model.ts`,
  `src/renderer/settings/IntegrationsSection.tsx`, `src/renderer/shell/ProjectSettings.tsx`
- `test/contract/integrations-claude-session.test.ts`, `test/contract/integrations-autopilot.test.ts`,
  `test/contract/integrations-codex.test.ts`, `test/contract/integrations-store.test.ts`,
  `test/contract/integrations-linked-machine.test.ts`, `test/unit/integrations-section.test.tsx`,
  `test/unit/settings-integrations.test.tsx` — новые случаи рядом

## Test-ы

- Contract (Seam 1) на таблице случаев: «Accounts» All или список, «On in» projects или all, запись Project-а есть, нет
  или выключена, аккаунт Project-а в списке или нет, Session обычная или Autopilot, Vendor Claude или Codex.
  Проверяется набор серверов, который получил fake Agent SDK или fake app-server.
- Unit: строка «Off: not allowed for …» во вкладке Project-а; «Off here».
- Fixture-ы — только с вымышленными аккаунтами домена `example.com`.
- Брифу — все unit и contract test-ы модулей, которые Ticket трогает.

## Готово, когда

- [ ] Contract test Seam 1 на таблице случаев: набор серверов fake SDK и fake app-server совпадает с ожиданием.
- [ ] «On in: all» не ставит галочку Autopilot; «Accounts» сильнее «On in».
- [ ] Unit test экранов: «Accounts», «On in», «Off here», причина выключения.
- [ ] `pnpm lint`, `pnpm typecheck`, `pnpm test` — exit 0; `ci-ok` зелёный на head PR.
