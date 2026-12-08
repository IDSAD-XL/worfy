# 10: Health check, Harness, guard и qmd — по папке каждого Vendor account

Type: task
Status: open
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
- [ ] Contract test: Harness в каждой папке аккаунта и `CODEX_HOME`; guard закрывает папки аккаунтов; qmd переводит
      collection.
- [ ] Датированные Amendment-ы ADR-0098, ADR-0109, ADR-0094, ADR-0122 влиты.
- [ ] `pnpm lint`, `pnpm typecheck`, `pnpm test` — exit 0; `ci-ok` зелёный на head PR.
