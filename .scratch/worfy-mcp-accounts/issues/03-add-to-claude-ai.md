# 03: «Add to claude.ai» — `claude mcp add --web` с папкой аккаунта Project-а, install link как запасной путь

Type: task
Status: blocked 2026-12-08T21:09Z
Blocked reason: ждёт приёмки worfy-integrations владельцем (worfy-integrations/11) и merge worfy-accounts/05 (аккаунт Project-а); когда оба есть — снять blocked
Blocked by: —
Source: [spec.md](../spec.md), «Ticket-ы», 3; «Решения владельца», 4, 9; «Решения советника без владельца», 6, 7;
«Решения по реализации» («Add to claude.ai»); «Решения по test-ам», Seam 3; истории 11, 12, 14; «Риски» («`--web` вне
терминала»); «Волны», Wave 1; критик, возражение 3;
[заметка для Orchestrator-а](../../../docs/product/project-accounts/для-orchestrator-а-три-epic-а.md), «Связи с другими
Epic-ами»

Кто: агент. Глубина review — `medium`.

## Что происходит

- Connector-ы claude.ai приходят за аккаунтом claude.ai; API у них нет, Consumer Terms запрещают scraping
  claude.com/marketplace.
- Claude Code 2.1.332 из Agent SDK 0.3.332 подходит по версии для `claude mcp add --web` (минимум 2.1.330 на Pro и Max,
  2.1.332 на Team и Enterprise); выполняет ли он `mcp add --web` не из терминала — не проверено.
- Аккаунт Project-а и папка его аккаунта — `worfy-accounts/05` и `08`.

## Что строить

1. **Сначала проверка**: Claude Code из пакета SDK выполняет `mcp add --web` не из терминала. Итог — в «Итог»; если нет,
   основным путём становится install link custom connector-а.
2. **«Add to claude.ai»**: `claude mcp add --web <name> <url>` с папкой аккаунта Project-а; после него worfy открывает
   страницу claude.ai, где человек нажимает Connect и входит в сервис. Подсказка называет аккаунт (метка, email,
   организация), под которым закончить вход. Если `--web` недоступен — install link.
3. **Строки «claude.ai only»** в списке worfy (первая — Slack) и ссылка «Browse Claude Marketplace» в окне Add
   integration — только ссылка.
4. **Codex**: в Project-е на Codex «Add to claude.ai» не показывается.
5. ADR: этот Ticket ADR не пишет.

## Где в коде

- `src/main/ipc/integrations.ts`, `src/shared/ipc/integrations.ts` — запуск `claude mcp add --web` с env папки аккаунта
  Project-а
- `src/main/agent/env.ts` — env агента для команды (только чтение, если хватает готового помощника)
- `src/shared/integrations/catalogue.ts` — строки «claude.ai only»
- `src/renderer/integrations/AddIntegrationDialog.tsx`, `src/renderer/integrations/dialogs.tsx` — кнопка, подсказка,
  ссылка «Browse Claude Marketplace»
- `test/contract/` — запуск команды с папкой аккаунта (имя — предложение агента); `test/unit/add-integration-dialog.test.tsx`;
  `test/e2e/integrations.spec.ts`

## Test-ы

- Contract (Seam 3): команда `mcp add --web` запущена с папкой аккаунта Project-а (fake `claude`); при её отказе
  открывается install link (открытие ссылки подменено).
- e2e: подсказка называет аккаунт Project-а; в Project-е на Codex кнопки нет.
- Fixture-ы — только с вымышленными аккаунтами домена `example.com`.
- Брифу — все unit и contract test-ы модулей, которые Ticket трогает.

## Готово, когда

- [ ] В «Итог» — проверка `mcp add --web` не из терминала с кодом выхода.
- [ ] Contract test: команда с папкой аккаунта Project-а; install link при отказе.
- [ ] e2e test: подсказка с аккаунтом; в Project-е на Codex кнопки нет.
- [ ] `pnpm lint`, `pnpm typecheck`, `pnpm test` — exit 0; `ci-ok` зелёный на head PR.
