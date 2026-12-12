# 08: Запуск в папке аккаунта — env Session, сверка входа при старте, Needs you; Add account виден

Type: task
Status: open
Blocked by: 01, 02, 04, 06
Source: [spec.md](../spec.md), «Ticket-ы», 7; «Решения владельца», 8, 16, 18; «Решения советника без владельца», 1, 10;
«Решения по реализации» («Запуск и сверка»); «Решения по test-ам», Seam 1; истории 14, 16–19, 35–37; «Волны», Wave 4;
критик, возражения 1 и 2; [заметка для Orchestrator-а](../../../docs/product/project-accounts/для-orchestrator-а-три-epic-а.md),
«ADR и Amendment-ы»

Кто: агент. Глубина review — `high`. Платформенный: папки и Keychain, ждёт Windows verdict.

## Что происходит

- Session-ы Claude Code получают env login shell (`$SHELL -ilc`, `src/main/agent/env.ts`). Codex Session получает env
  самого worfy: `processEnv = spawnOptions.env ?? process.env` (`src/main/vendors/codex/session.ts:999`), поэтому
  `CODEX_HOME` из профиля shell до неё не доходит.
- `accountInfo()` спрашивают на каждом старте Session Claude Code (`src/main/vendors/claude/account.ts`, ADR-0009).
- Проверка входа New session помнит ответ «Vendor вошёл» до выхода из app, ключ — Vendor (`signInRefusal`,
  `src/main/agent/node-sessions.ts:251`).
- Итог spike-а (Ticket 01) говорит, можно ли спросить `accountInfo()` до первого сообщения и что делает диалог «This
  session belongs to another account» в SDK. Читатели видят папки аккаунтов (Ticket 02); аккаунт записан у Session
  (Ticket 06); Add account готов и скрыт (Ticket 04).

## Что строить

1. **env Session в папке аккаунта**: `CLAUDE_CONFIG_DIR` у Claude Code, `CODEX_HOME` у Codex; первому аккаунту
   переменная не ставится (решение советника 1). Путь — той же строкой, как записан у аккаунта. Папка Codex создаётся
   до старта app-server. Аккаунт — из записи Session (Ticket 06).
2. **Codex получает env агента** (login shell), как Claude Code, и `CODEX_HOME` своего аккаунта.
3. **Сверка входа при старте каждого процесса**: вход папки против отпечатка аккаунта (`accountInfo()` у Claude Code,
   `account/read` у Codex) — до первого сообщения, если spike подтвердил, что так можно. Не совпало: процесс
   останавливается, ничего не отправив; Autopilot и scheduled run кончаются с причиной; в Needs you — «Claude account
   "Work" is signed in as another account» с «Sign in again» (Terminal входа) и «Use this sign-in» (новый отпечаток,
   старые Session-ы аккаунта — только чтение).
4. **Проверка входа New session** — ключ пара (Vendor, аккаунт): вход одного аккаунта не отвечает за другой.
5. **`CLAUDE_CODE_DISABLE_ACCOUNT_DIALOG` не ставится** (решение владельца 16). Если по итогу spike-а диалог в SDK
   вешает Session, worfy ловит это по timeout-у старта и поступает как при несовпадении входа.
6. **Add account виден** в Settings → Vendors (решение советника 10).
7. **ADR.** Датированные Amendment-ы:
   - ADR-0007 (окружение процесса Claude Code): env login shell плюс `CLAUDE_CONFIG_DIR` аккаунта, у первого аккаунта
     переменной нет;
   - ADR-0009 (проверка входа через `accountInfo()`): при старте вход сверяется с отпечатком аккаунта, при несовпадении
     ничего не уходит; проверка New session — по паре (Vendor, аккаунт);
   - ADR-0094 (seam Vendor-ов): Session получает Vendor account; Codex получает env агента и `CODEX_HOME` аккаунта;
     token-ы — в папке аккаунта, а строка 44 называет `~/.claude` и `~/.codex`.

## Где в коде

- `src/main/agent/env.ts` — env агента с переменной папки аккаунта
- `src/main/vendors/claude/session.ts`, `src/main/vendors/claude/options.ts`, `src/main/vendors/claude/query.ts`,
  `src/main/vendors/claude/account.ts` — env и сверка входа Claude Code
- `src/main/vendors/codex/session.ts` (`:999`), `src/main/vendors/codex/app-server.ts`,
  `src/main/vendors/codex/account.ts` — env агента и `CODEX_HOME` у Codex, папка до старта
- `src/main/agent/node-sessions.ts` (`:251`), `src/main/agent/app-node-sessions.ts` — проверка New session по паре
- `src/main/autopilot/run.ts`, `src/main/schedules/run.ts` — остановка с причиной
- `src/main/asks/sources.ts`, `src/renderer/project-panel/needs-you.ts`,
  `src/renderer/project-panel/needs-you-actions.ts`, `src/renderer/project-panel/NeedsYou.tsx` — пункт аккаунта
- `src/renderer/settings/VendorsSection.tsx` — Add account виден
- `docs/adr/0007-claude-code-launch-environment.md`, `docs/adr/0009-claude-code-login-check-account-info.md`,
  `docs/adr/0094-vendor-seam.md` — датированные Amendment-ы
- `test/contract/integrations-claude-session.test.ts`, `test/contract/integrations-autopilot.test.ts`,
  `test/contract/harness-plugin.test.ts`, `test/unit/agent-env.test.ts` — prior art и новые случаи
- `test/contract/` — новый test Seam 1 с fake Agent SDK и fake app-server Codex (имя — предложение агента)

## Test-ы

- Contract (Seam 1) с fake Agent SDK и fake app-server Codex: Session Project-а на втором аккаунте стартует с его
  папкой; на первом — без переменной; две Session-ы двух Project-ов на разных аккаунтах идут одновременно; несовпадение
  отпечатка — ни одно сообщение не дошло до fake SDK, есть пункт Needs you, Autopilot run кончился с причиной.
- Contract: Codex получает env агента и `CODEX_HOME` аккаунта; проверка New session — по паре (Vendor, аккаунт).
- Fixture-ы — только с вымышленными аккаунтами домена `example.com`.
- Брифу — все unit и contract test-ы модулей, которые Ticket трогает.

## Готово, когда

- [ ] Contract test Seam 1: env по аккаунту, две Session-ы на двух аккаунтах одновременно, несовпадение входа — ничего
      не отправлено, Needs you, Autopilot кончился с причиной.
- [ ] Contract test: Codex на env агента с `CODEX_HOME` аккаунта; проверка New session по паре (Vendor, аккаунт).
- [ ] Add account виден в Settings → Vendors.
- [ ] Датированные Amendment-ы ADR-0007, ADR-0009, ADR-0094 влиты.
- [ ] `pnpm lint`, `pnpm typecheck`, `pnpm test` — exit 0; `ci-ok` зелёный на head PR.
