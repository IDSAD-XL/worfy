# 03: Session Claude Code задаёт вопрос `profile_propose` на своём PermissionGate

Type: task
Status: done 2026-12-16T01:29Z
PR: #3127
Branch: worfy-profile-proposal/03
Blocked by: 02
Source: [spec.md](../spec.md), «Ticket-ы», 3; «Решения без владельца», D1, D2; «Решено при нарезке» (два ответа, сам
вызов без карточки, мимо approval policy); «Безопасность»; «Риски» («Две карточки на одно предложение»); истории 1, 2, 6

Кто: агент. Глубина review — `high` (путь агента к настройке условия merge).

## Что происходит

Номера строк — по main `12ac5c3c9`.

- После Ticket-а 02 tool `profile_propose` ждёт в контексте canvas asker (`ProfileChangeAsker`). Без него tool только
  отказывает.
- Gate Session-а Vendor-драйвер получает в `SessionStart.permissions`, а `unattended` — там же
  (`src/main/vendors/session.ts:147`, `:156`, `:165`).
- Образец вопроса, который задаёт не tool Claude Code, а worfy: `claudeProductWriteAsker`
  (`src/main/vendors/claude/session.ts:316-336`). Он кладёт вопрос на gate Session-а и читает `unattended` при каждом
  вызове. Драйвер даёт его только Product Session-у (`:721`), через поле `QueryRequest.askProductWrite`
  (`src/main/agent/session/types.ts:216-221`).
- Canvas Claude Code получает `CanvasRequest` из `QueryRequest` в `canvasOrNull` (`src/main/vendors/claude/query.ts:73-79`,
  вызов на `:443`). Сейчас туда идут только `cwd`, `resume` и `kind`.
- Gate запоминает ответ `allow_always` по subject и потом отвечает им сам (`src/main/agent/permissions.ts:106-110`,
  `:184-197`). Вне Bypass permissions Claude Code спрашивает перед любым tool (`docs/features/sessions.md:314`), так что
  сам вызов `mcp__worfy-canvas__profile_propose` даст ещё одну карточку перед карточкой предложения.

## Что делаем

1. **Asker поверх gate** — новый модуль `src/main/agent/profile-change.ts`, общий для Vendor-ов (его возьмёт и
   Ticket 04): `profileChangeAsker(opts: Pick<SessionStart, 'permissions' | 'unattended'>): ProfileChangeAsker`.
   - `opts.unattended` в момент вызова — ответ `unattended`, вопроса нет.
   - Вопрос: `toolName` `profile_propose`; `subject` — имя, которого нет ни у одного tool-а (например
     `worfy:profile-change`); `title` `Agent proposes <field> = <value>` (это строка Needs you,
     `src/main/asks/sources.ts:153-159`); `description` — причина; `input` — `{field, current, proposed, reason}`;
     ответы Accept (`allow`) и Decline (`deny`), без `allow_always`; сигнал — из handler-а.
   - Ответ: Accept → `accept`, Decline → `decline`, `null` (отмена, закрытие Session-а, 10 минут) → `cancelled`.
2. **Поле `QueryRequest.profileChange?`** в `types.ts`. Драйвер Claude Code ставит его каждой Session-е, кроме Product
   Session.
3. **`canvasOrNull`** передаёт его в `CanvasRequest`.
4. **Сам вызов без карточки.** Вызов `mcp__worfy-canvas__profile_propose` Session пропускает без запроса permission:
   сам по себе он ничего не пишет, вопрос задаёт карточка предложения. Где — в `liveCanUseTool`
   (`src/main/vendors/claude/session.ts:267-271`), если test покажет, что Claude Code спрашивает о нём.
5. **Мимо approval policy.** Asker зовёт `permissions.ask` сам, а не через `canUseTool`, поэтому auto-approval и режим
   permission его не отвечают. Test это закрепляет.

Границы: Codex — Ticket 04; вид карточки — Ticket 05. Здесь карточка рисуется прежней `PermissionCard` с `input` как JSON.

## Готово, когда

- [ ] Contract test: Session Claude Code на fake agent; tool `profile_propose` её canvas вызывается напрямую, через
      server, который драйвер собрал для этой Session (fake agent MCP tool-ов не зовёт) → в её event-ах `permission_request`
      с `toolName` `profile_propose`, `input` `{field, current, proposed, reason}`, двумя ответами без `allow_always`;
      ответ `allow` через `answerPermission` → в sandbox Profile записано поле, ответ tool-а `Written: …`.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/profile-propose-session.test.ts` exit 1 before the change (7 of 9 red), exit 0 after · mac - · 3612cc175f5c32ec27b53ea5f8f71321c362f526
- [ ] Contract test: `deny` ничего не пишет; закрытие Session-а во время ожидания → `cancelled`, ничего не записано.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/profile-propose-session.test.ts` exit 1 before the change, exit 0 after (Decline, Session closed, agent cancel) · mac - · 3612cc175f5c32ec27b53ea5f8f71321c362f526
- [ ] Contract test: в той же Session до этого ответили «Always allow» на запрос с subject
      `mcp__worfy-canvas__profile_propose` — карточка предложения всё равно открывается и ждёт ответа.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/profile-propose-session.test.ts` exit 1 before the change, exit 0 after · mac - · 3612cc175f5c32ec27b53ea5f8f71321c362f526
- [ ] Contract test: Session `unattended` → ответ `unattended`, `permission_request` нет; Product Session → отказ
      Ticket-а 02, `permission_request` нет.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/profile-propose-session.test.ts` exit 0; the asker mutant without the unattended check is red · mac - · 3612cc175f5c32ec27b53ea5f8f71321c362f526
- [ ] Contract test: в режиме default `canUseTool` Session-а на `mcp__worfy-canvas__profile_propose` отвечает allow без
      `permission_request`; на предложение — одна карточка, карточка предложения.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/profile-propose-session.test.ts` exit 1 before the change, exit 0 after · mac - · 3612cc175f5c32ec27b53ea5f8f71321c362f526
- [ ] `pnpm lint`, `pnpm typecheck` — exit 0; `ci-ok` зелёный на head PR.
- [ ] (вручную) На Mac владельца, в sandbox Project-е со списком `mcp.allowed`, где есть `worfy-canvas`: Session Claude
      Code по просьбе вызывает `profile_propose` для `workflow.ci_check`; в Session view появляется карточка запроса
      (пока с JSON), Accept пишет поле, `profile --field workflow.ci_check` печатает значение.

## Тесты

- `test/contract/profile-propose-session.test.ts` (новый) — критерии 1–5; fake agent и sandbox Profile — как в
  `test/contract/permissions.test.ts` и `test/contract/profile-edit.test.ts`.
- Брифу — все unit и contract test-ы модулей, которые Ticket трогает: `test/contract/permissions.test.ts`,
  `test/unit/agent-query-factory.test.ts`, `test/contract/integrations-claude-session.test.ts`,
  `test/contract/profile-propose.test.ts`, `test/contract/profile-propose-session.test.ts`.

## Где в коде

- `src/main/agent/profile-change.ts` (новый) — `profileChangeAsker`
- `src/main/agent/session/types.ts` — `QueryRequest.profileChange?` рядом с `askProductWrite` (`:216-221`)
- `src/main/vendors/claude/session.ts` — asker Session-е (`:721`), вызов без карточки (`:267-271`)
- `src/main/vendors/claude/query.ts` — `canvasOrNull` (`:73-79`)
- `test/contract/profile-propose-session.test.ts` (новый)

## Итог

- Сначала падающий: `test/contract/profile-propose-session.test.ts` (9 test-ов). Session — настоящая: `SessionRegistry`
  поверх драйвера Claude (`claudeSessions`) и `sdkQueryFactory` с настоящим `canvasForSession` sandbox Project-а; от fake agent
  только `query()`. Tool зовётся через SDK server из `mcpServers` этой Session-ы (MCP Client по `InMemoryTransport`). До
  правки — exit 1, 7 из 9 красные; после — exit 0. Два зелёных до правки — unattended и Product Session: tool и без
  asker-а отказывал.
- Asker — `profileChangeAsker` в `src/main/agent/profile-change.ts`, общий для Vendor-ов. Subject
  `worfy:profile-change`, ответы `allow` (Accept) и `deny` (Decline), title `Agent proposes <field> = <value>`,
  description — причина. Драйвер ставит его каждой Session-е, кроме Product Session (`src/main/vendors/claude/session.ts:736`);
  `canvasOrNull` передаёт его в `CanvasRequest` (`src/main/vendors/claude/query.ts:82`).
- Вызов без карточки: `liveCanUseTool` пропускает `mcp__worfy-canvas__profile_propose` сразу, и в unattended Session
  тоже (`session.ts:281`): агент Autopilot читает отказ tool-а с советом записать предложение в отчёт, а не общий отказ
  permission.
- Находка ревью #3112: обёртка `tool()` в `claudeMcpServer` теряла `extra.signal` (`src/main/vendors/claude/mcp.ts:305`).
  Теперь отмена вызова агентом закрывает карточку, как на пути Codex по HTTP. Test «the agent cancels the call» без
  правки красный.
- Feature pages: `docs/features/cards.md` (строка `profile_propose`: как спрашивает, отмена, Codex пока отказывает),
  `docs/features/sessions.md` (вызов `profile_propose` своей карточки не даёт). Вне «Где в коде» по брифу:
  `src/main/vendors/claude/mcp.ts` и эти две страницы.
- Mutant-ы (в дереве, с возвратом): без передачи signal — красный «the agent cancels the call»; без пропуска вызова в
  `liveCanUseTool` — красный test режима default; asker без проверки `unattended` — красный test unattended Session.
- Не проверено: `ci-ok` (ждёт Orchestrator), ручной пункт 7. Token-ы: не знаю.
