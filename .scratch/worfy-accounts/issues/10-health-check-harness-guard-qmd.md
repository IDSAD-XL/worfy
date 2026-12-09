# 10: Health check, Harness, guard и qmd — по папке каждого Vendor account

Type: task
Status: done 2026-12-09T10:04Z
PR: #2834
Branch: worfy-accounts/10
Blocked by: 03
Source: [spec.md](../spec.md), «Ticket-ы», 9; «Решения владельца», 10, 20; «Решения советника без владельца», 4, 5;
«Решения по реализации» («Harness и guard», «Интерфейс»); истории 25, 26, 28, 39; «Волны», Wave 2;
[заметка для Orchestrator-а](../../../docs/product/project-accounts/для-orchestrator-а-три-epic-а.md), «ADR и Amendment-ы»

Кто: агент. Глубина review — `high`: правит `harness/` и guard. Платформенный: ждёт Windows verdict.

## Что происходит

- Строка Health check Claude Code одна на Machine и critical (`src/main/first-run/checks.ts`); строка Codex
  non-critical и есть, только когда есть `CODEX_HOME` (`src/main/first-run/vendor-checks.ts`).
- Harness ставится и обновляется в папку Claude Code из `process.env` worfy, обычно `~/.claude`
  (`src/main/harness/install.ts`, `src/main/ipc/harness.ts`, после Update — `src/main/update/harness-after-update.ts`).
  Codex: `codex plugin add` и агенты в `<CODEX_HOME>/agents/`, hooks выключены до одобрения
  (`src/main/harness/codex-install.ts`, `src/main/vendors/codex/harness-hooks.ts`).
- Guard Harness закрывает только `<home>/.claude` и `<home>/.codex`, открыты `projects/*/memory` и `plans`
  (`harness/lib/protected-areas.cjs`, `src/main/agent/auto-approve/roots.ts`). Папки, закрытые для записи Product
  Session, — `productClosedFolders` (`src/main/vendors/claude/query.ts:308`).
- Collection qmd `<project>-memory` строит путь из `CLAUDE_CONFIG_DIR` процесса (`harness/bin/qmd-collections`); если
  collection уже есть с другим путём, скрипт отказывает (exit 1).
- Папка данных Harness (`~/.claude/worfy-harness`) берётся от домашней папки, а не от `CLAUDE_CONFIG_DIR`
  (`harness/hooks/eval-env.cjs:36-38`) — так и остаётся.

## Что строить

1. **Health check**: строка входа на каждый Vendor account; critical, если им пользуется открытый Project, иначе
   non-critical; Fix открывает Terminal входа. Non-critical строка «вход в MCP Codex общий с другими аккаунтами» с Fix —
   для первой и подключённых папок Codex без `mcp_oauth_credentials_store = "file"` (решение владельца 20).
2. **Harness**: установка и обновление — в папку каждого Vendor account (для `claude` в Terminal-е), Codex — в каждую
   `CODEX_HOME` с одобрением hooks в каждой. Папка данных Harness остаётся одна на Machine.
3. **Guard** закрывает папки Vendor account так же, как `~/.claude` и `~/.codex`, с теми же открытыми местами memory и
   plans; `productClosedFolders` включает папки аккаунтов.
4. **qmd**: после смены аккаунта Project-а collection `<project>-memory` переводится на путь из папки нового аккаунта, а
   не отказывает.
5. **ADR.** Датированные Amendment-ы:
   - ADR-0098 — protected areas (области, куда guard не пускает запись агентов) включают папки аккаунтов, как `~/.claude`
     и `~/.codex` в строке 39, с теми же открытыми местами memory и plans;
   - ADR-0109 — строка входа на каждый Vendor account, critical, если им пользуется открытый Project;
   - ADR-0094 — агенты worfy для Codex ставятся в каждую `CODEX_HOME`, а строка 65 называет только `~/.codex/agents/`;
   - ADR-0122 — marketplace Harness и plugin регистрируются в `settings.json` каждой папки аккаунта; папка данных Harness
     `~/.claude/worfy-harness` остаётся одна.
   Читать и ADR-0040 (доставка Harness через локальный marketplace).
6. Правка `harness/` — по правилам Profile-а для Ticket-а, который правит `harness/` (`rules-history.md`).

## Где в коде

- `src/main/first-run/checks.ts`, `src/main/first-run/vendor-checks.ts`, `src/renderer/settings/HealthSection.tsx`
- `src/main/harness/install.ts`, `src/main/ipc/harness.ts`, `src/main/update/harness-after-update.ts`
- `src/main/harness/codex-install.ts`, `src/main/vendors/codex/harness-hooks.ts`
- `harness/lib/protected-areas.cjs`, `src/main/agent/auto-approve/roots.ts`, `src/main/vendors/claude/query.ts`
  (`productClosedFolders`, `:308`)
- `harness/bin/qmd-collections`, `src/main/harness/qmd.ts`
- Read only: `harness/hooks/eval-env.cjs` — папка данных Harness не меняется
- `docs/adr/0098-approval-policy.md`, `docs/adr/0109-health-check-row-levels-and-feature-reports.md`,
  `docs/adr/0094-vendor-seam.md`, `docs/adr/0122-harness-github-marketplace-channel.md` — датированные Amendment-ы
- `test/contract/first-run-checks.test.ts`, `test/contract/harness-install.test.ts`,
  `test/contract/harness-codex-install.test.ts` и test-ы guard и qmd по имени (grep) — новые случаи рядом

## Test-ы

- Contract: строка входа на аккаунт — critical только при открытом Project-е на нём; строка «вход в MCP Codex общий»
  для папки без файла входа.
- Contract: установка Harness — в каждую папку аккаунта и каждую `CODEX_HOME` (fixture-папки), папка данных Harness одна.
- Contract: guard отказывает в записи в папку аккаунта и пускает в её `projects/*/memory` и `plans`.
- Contract: `qmd-collections` переводит collection на новую папку, exit 0.
- Fixture-ы — только с вымышленными аккаунтами домена `example.com`.
- Брифу — все unit и contract test-ы модулей, которые Ticket трогает.

## Готово, когда

- [ ] Contract test Health check: строка на аккаунт, critical по открытому Project-у; строка MCP Codex с Fix.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/first-run-checks.test.ts test/unit/health-severity.test.ts` exit 0 · mac - · 9a0da48cdfc02c5954b4e8cb01386acbd2d167ce
  - evidence: review pass · PR #2834 · - - · 7f43a9fb437ccd45e5945c6b3dbf59613b47e66c
- [ ] Contract test: Harness в каждой папке аккаунта и `CODEX_HOME`; guard закрывает папки аккаунтов; qmd переводит
      collection.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/harness-install.test.ts test/contract/harness-codex-install.test.ts test/contract/codex-harness-hooks.test.ts test/contract/guard-policy-parity.test.ts`, `bash harness/hooks/tests/guard-areas.test.sh`, `bash harness/bin/tests/qmd-collections.test.sh` exit 0 · mac - · 9a0da48cdfc02c5954b4e8cb01386acbd2d167ce
  - evidence: review pass · PR #2834 · - - · 7f43a9fb437ccd45e5945c6b3dbf59613b47e66c
- [ ] Датированные Amendment-ы ADR-0098, ADR-0109, ADR-0094, ADR-0122 влиты.
  - evidence: commit pass · worfy-accounts/10: Health check, Harness, guard and qmd follow the folder of each Vendor account · - - · 9a0da48cdfc02c5954b4e8cb01386acbd2d167ce
  - evidence: review pass · PR #2834 · - - · 7f43a9fb437ccd45e5945c6b3dbf59613b47e66c
- [ ] `pnpm lint`, `pnpm typecheck`, `pnpm test` — exit 0; `ci-ok` зелёный на head PR.
  - evidence: ci-check pass · https://github.com/IDSAD-XL/worfy/actions/runs/48273698326/job/148208691859 · ci - · 7f43a9fb437ccd45e5945c6b3dbf59613b47e66c

## Итог

- **Health check.** Строка `account-login` («Sign-in · <имя>») на каждый аккаунт, добавленный после первого, с Fix
  «Sign in…» (Terminal входа). Первый аккаунт остаётся строкой `claude-login`/`codex-login`; при двух аккаунтах Claude
  Code у `claude-login` появляется имя аккаунта. Строки аккаунтов Claude Code critical, только пока ими пользуется
  Project из списка («открытый Project» прочитан так: у ProjectStore нет состояния «закрыт»); строки Codex non-critical
  всегда — со вторым аккаунтом Codex к нему привязан каждый Project, даже без Codex. Строка `codex-mcp-login`
  («MCP sign-ins · <имя>») — на каждую папку Codex без `mcp_oauth_credentials_store = "file"`, когда у Codex два
  аккаунта и больше; Fix идёт через новый `local` канал `vendors.codexMcpFileStore` с диалогом в main, потому что
  `src/main/first-run/actions.ts` в этой Wave правит Ticket 07.
- **Harness.** Установка и обновление Claude Code — в каждую существующую папку аккаунта (`CLAUDE_CONFIG_DIR` этой
  папки, копия одна в папке данных Harness); Codex — в каждую `CODEX_HOME` аккаунта, одобрение hooks спрашивается у
  каждой. Пока в папке аккаунта нет Harness, статус — `outdated`, поэтому установка после Update проходит и по ней
  (`harness-after-update.ts` не менялся). Папку, где Harness поставлен руками, worfy не трогает.
- **Guard.** `protected-areas.cjs` закрывает `CLAUDE_CONFIG_DIR`, `CODEX_HOME` Session-а и папки из
  `vendor-accounts.json` как `~/.claude` и `~/.codex`, с теми же открытыми memory и plans; `roots.ts` — то же,
  `productClosedFolders` добавляет папки аккаунтов.
- **qmd.** `qmd-collections`, запущенный с `CLAUDE_CONFIG_DIR` нового аккаунта, переводит `<project>-memory` на
  память Project-а там (и `qmd.covers`), exit 0. Сам после смены аккаунта он не запускается: вызов из смены аккаунта
  (`src/main/projects/accounts.ts`) вне следа Ticket-а.
- Правки вне «Где в коде»: `src/shared/ipc/first-run.ts`, `src/shared/health/severity.ts`, `src/shared/ipc/vendors.ts`,
  `src/main/ipc/vendors.ts`, `src/main/vendors/account-folders.ts`, `src/main/ipc/first-run.ts`,
  `src/renderer/shell/FirstRunChecks.tsx`, `src/main/agent/auto-approve/policy.ts`, `src/main/vendors/harness-hooks.ts`
  (необязательный `trustIn` части driver-а: `src/main/ipc/harness.ts` не может импортировать часть Codex напрямую —
  это держит `test/contract/codex-harness-hooks.test.ts`), `harness/lib/README.md`.
- Не проверено: Windows (ждёт Windows verdict); сведение ответов о hooks всех папок Codex в `src/main/ipc/harness.ts` и окружение `appCodexStarterIn` — только
  typecheck (сам `trustIn` проверен на fake app-server); диалог
  `/hooks` по-прежнему называет одну папку Codex.
