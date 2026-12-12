# 01: «Accounts» и «On in» у Integration — модель, модуль «какие Integration-ы получает Session», Autopilot, экраны

Type: task
Status: done 2026-12-12T14:18Z
PR: #2870
Branch: worfy-mcp-accounts/01
Blocked by: —
Source: [spec.md](../spec.md), «Ticket-ы», 1; «Решения владельца», 2; «Решения советника без владельца», 1–3, 7;
«Решения по реализации» («Модель», «Интерфейс»); «Решения по test-ам», Seam 1; истории 1, 3–6, 10, 13, 16; «Риски»
(«Integration во всех Project-ах приносит лишние tools», «Accounts: All по умолчанию»); «Волны», Wave 1;
[заметка для Orchestrator-а](../../../docs/product/project-accounts/для-orchestrator-а-три-epic-а.md), «Связи с другими
Epic-ами» и «ADR и Amendment-ы»

Владелец 2026-12-12: начать без приёмки worfy-integrations 11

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
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/integrations-session-set.test.ts` exit 0 · mac - · ee5eb76cdffb0f4b9b0c2b9b01a909d9781d44da
  - evidence: review pass · PR #2870 · - - · 64b52e9bd7bb2a4d1e79006a1dd0806eb4a8166a
- [ ] «On in: all» не ставит галочку Autopilot; «Accounts» сильнее «On in».
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/integrations-session-set.test.ts test/unit/integrations-section.test.tsx` exit 0 · mac - · ee5eb76cdffb0f4b9b0c2b9b01a909d9781d44da
  - evidence: review pass · PR #2870 · - - · 64b52e9bd7bb2a4d1e79006a1dd0806eb4a8166a
- [ ] Unit test экранов: «Accounts», «On in», «Off here», причина выключения.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/integrations-section.test.tsx test/unit/settings-integrations.test.tsx` exit 0 · mac - · ee5eb76cdffb0f4b9b0c2b9b01a909d9781d44da
  - evidence: review pass · PR #2870 · - - · 64b52e9bd7bb2a4d1e79006a1dd0806eb4a8166a
- [ ] `pnpm lint`, `pnpm typecheck`, `pnpm test` — exit 0; `ci-ok` зелёный на head PR.
  - evidence: ci-check pass · https://github.com/IDSAD-XL/worfy/actions/runs/48982139589/job/150661800445 · ci - · 64b52e9bd7bb2a4d1e79006a1dd0806eb4a8166a

## Итог

- **Модель** (`src/shared/integrations/types.ts`): у Integration два необязательных поля — `onIn` (`projects` или
  `all`; нет поля — `projects`) и `accounts` (по Vendor-у `all` или список id Vendor account; нет Vendor-а — `all`).
  Старый `integrations.json` читается как раньше. `projectEntryOf` даёт запись Project-а: свою, а для «On in: all» без
  записи — запись по умолчанию (включена, tools All, Autopilot выключен). `integrationAllowed` — проверка «Accounts».
  Хранилище — `setOnIn` и `setAccounts` в `src/main/integrations/store.ts`.
- **Один модуль** — `src/main/integrations/session-set.ts`: `integrationsOn` (включена в Project-е и разрешена
  аккаунту), `givenTo` (Autopilot), `readIntegrationsOn` (читает настройки Project-а и его аккаунт Vendor-а через
  `projectVendorAccount`). Его спрашивают Session Claude (`projectIntegrationsResolver`), Session Codex
  (`codexIntegrations`), Autopilot (те же Session-ы без человека) и строки работающей Session (`integrationRowFacts`).
  Health check (`src/main/integrations/health.ts`) тоже считает «On in: all» включённой в Project-е без записи.
- **Аккаунт Session** — аккаунт, который Project называет для Vendor-а сейчас. `SessionStart.account` до драйверов не
  доходит (это Ticket 08 Epic-а `worfy-accounts`), а Session продолжается только под текущим аккаунтом Project-а
  (`sameSessionAccount`), поэтому это один аккаунт.
- **Каналы** (`src/shared/ipc/integrations.ts`, `src/main/ipc/integrations.ts`): `integrations.setOnIn` и
  `integrations.setAccounts` — `project` `write`, `projectId` необязателен (Settings → Integrations его не называет);
  аккаунт из списка должен быть аккаунтом этого Vendor-а на Machine. `integrations.list` отдаёт `blocked` (аккаунты
  Project-а, которым Integration не разрешена) и `accounts` (аккаунты Machine с метками, без email);
  `integrations.machine` — `accounts`. Список, статусы, «Used in» и вопрос Remove считают «On in: all».
- **Экраны**: `IntegrationReach` в `src/renderer/integrations/IntegrationsSection.tsx` — «On in» и «Accounts» (строка на
  Vendor: All или отмеченные аккаунты) и подсказка, когда у Vendor-а два аккаунта и больше. Вкладка Project-а: метка
  «On in all Projects», галочка «Off here», строка «Off: not allowed for "Personal"» (или «Off in Codex: …», если
  выключена для одного Vendor-а). Settings → Integrations: «All Projects» и те же настройки. Тексты — `notAllowedText`,
  `nextAccounts` в `src/renderer/integrations/model.ts`.
- **Test-ы**: `test/contract/integrations-session-set.test.ts` — таблица Seam 1 (17 случаев × Claude и Codex + порядок);
  новые случаи в `integrations-store`, `integrations-linked-machine`, `integrations-health`, `integrations-section`,
  `settings-integrations`. Мутанты: без проверки «Accounts» — 10 красных; Codex читает строку Claude — 2; «On in: all»
  ставит Autopilot — 2; `integrations.list` без `projectEntryOf` — 1; Health без «On in: all» — 1.
- **Документ функции**: `docs/features/integrations.md` и перевод — On in, Accounts, Off here, модуль и test.
- **Не проверено**: `pnpm test` целиком и gate (бриф: gate на этой Mac зависает), e2e, ручной вид экрана, `ci-ok`.
