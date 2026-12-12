# 03: «Add to claude.ai» — `claude mcp add --web` с папкой аккаунта Project-а, install link как запасной путь

Type: task
Status: done 2026-12-12T19:31Z
PR: #2884
Blocked by: —
Source: [spec.md](../spec.md), «Ticket-ы», 3; «Решения владельца», 4, 9; «Решения советника без владельца», 6, 7;
«Решения по реализации» («Add to claude.ai»); «Решения по test-ам», Seam 3; истории 11, 12, 14; «Риски» («`--web` вне
терминала»); «Волны», Wave 1; критик, возражение 3;
[заметка для Orchestrator-а](../../../docs/product/project-accounts/для-orchestrator-а-три-epic-а.md), «Связи с другими
Epic-ами»
Владелец 2026-12-12: начать без приёмки worfy-integrations 11; worfy-accounts 05 done (#2815).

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
  - evidence: commit pass · worfy-mcp-accounts/03: Add to claude.ai runs claude mcp add --web with the Project's account folder, install link on refusal · - - · 7e39cbd8c749e597a054d86e1ff394e319f312fc
  - evidence: review pass · PR #2884 · - - · 30fe6a7e3b71e0f837533cb069e2ddceb9b6c59a
- [ ] Contract test: команда с папкой аккаунта Project-а; install link при отказе.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/integrations-claude-ai.test.ts` exit 0 · mac - · 7e39cbd8c749e597a054d86e1ff394e319f312fc
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/integrations-claude-ai.test.ts` exit 0 · mac - · bd002789374afe0cb7848fd86d025b7f0af29f53
  - evidence: review pass · PR #2884 · - - · 30fe6a7e3b71e0f837533cb069e2ddceb9b6c59a
- [ ] e2e test: подсказка с аккаунтом; в Project-е на Codex кнопки нет.
  - evidence: review pass · PR #2884 · - - · 30fe6a7e3b71e0f837533cb069e2ddceb9b6c59a
- [ ] `pnpm lint`, `pnpm typecheck`, `pnpm test` — exit 0; `ci-ok` зелёный на head PR.
  - evidence: ci-check pass · https://github.com/IDSAD-XL/worfy/actions/runs/49014961403/job/150767734123 · ci - · 30fe6a7e3b71e0f837533cb069e2ddceb9b6c59a

## Итог

- **Проверка `mcp add --web` не из терминала (пункт 1)** — провёл Orchestrator 2026-12-12; агент настоящий binary не
  запускал. Claude Code 2.1.332 из пакета SDK (0.3.332), `CLAUDE_CONFIG_DIR` — пустая папка (вход не выполнен), stdin
  `/dev/null`: `claude mcp add --help` опции `--web` не называет; `claude mcp add --web probe https://localhost:9/mcp` —
  код выхода 1, stderr «--web isn't available yet. To add the server to your local config, remove --web and use
  --transport http for an https address.» Значит, сегодня работает запасной путь — install link. Проверка под
  выполненным входом — за владельцем: она создаёт connector в настоящем аккаунте claude.ai.
- **Строки «claude.ai only»** (`src/shared/integrations/catalogue.ts`, `CLAUDE_AI_ONLY`): пока одна — Slack,
  `https://mcp.slack.com/mcp`. Это не строки каталога: Integration из них не добавляется. Там же `claudeAiInstallLink`
  (`claude.ai/customize/connectors?modal=add-custom-connector&connectorName=…&connectorUrl=…`), страница connector-ов
  claude.ai и адрес Claude Marketplace.
- **Каналы** (`src/shared/ipc/integrations.ts`, `src/main/ipc/integrations.ts`), оба `local`:
  `integrations.claudeAi` — аккаунт Claude Project-а для подсказки (метка, email, организация) и `offered: false` для
  Project-а с `defaultVendor: codex`; `integrations.addToClaudeAi` — запускает `claude mcp add --web <name> <url>`
  (WORFY_CLAUDE или binary SDK, как у установщика Harness) с `CLAUDE_CONFIG_DIR` папки аккаунта Project-а (у первого
  аккаунта переменной нет), stdin закрыт, предел 2 минуты. Код 0 — открывается страница claude.ai из вывода команды,
  иначе страница connector-ов; любой отказ (ненулевой код, нет binary, нет ответа) — install link и причина. Project на
  Codex и сервис не из «claude.ai only» — отказ, ничего не запускается. worfy ничего не пишет.
- **Экран** (`src/renderer/integrations/AddIntegrationDialog.tsx`, `dialogs.tsx`, `model.ts`): в Add integration под
  списком worfy — группа «claude.ai only» со строкой Slack и кнопкой «Add to claude.ai», строка с аккаунтом Project-а
  («Work · dev@example.com · Example Org») и ссылкой «Browse Claude Marketplace» (только ссылка). Кнопка открывает шаг
  `AddToClaudeAi`: снова аккаунт, затем запуск и что открылось. В Project-е на Codex ничего из этого нет.
- **Test-ы**: contract `test/contract/integrations-claude-ai.test.ts` с заменой Claude Code
  `test/fixtures/integrations/claude-mcp-web-stub.mjs` (отказ 2.1.332, принятие со страницей и без); unit — новые
  случаи в `test/unit/add-integration-dialog.test.tsx`; e2e — новый test в `test/e2e/integrations.spec.ts` (локально не
  запускался, правило владельца). Мутанты: без `CLAUDE_CONFIG_DIR` — 2 красных; install link заменён страницей
  claude.ai — 2; аккаунт, которого нет на Machine, заменён первым — 1; группа показана Project-у на Codex — 1;
  подсказка без email и организации — 3. Review r1: предел передаётся через `ClaudeAiDeps`; на пределе SIGTERM, через
  5 с SIGKILL, ответ — по `exit` (не позже секунды после него); stub-режимы `wait` и `hang`; мутанты без SIGTERM и без
  SIGKILL — по 1 красному.
- **Документ функции**: `docs/features/integrations.md` и перевод — раздел «Add to claude.ai», модуль и test-ы.
- **Не проверено**: `--web` под выполненным входом (владелец); `pnpm test` целиком и gate (бриф: gate на этой Mac
  зависает); e2e локально; вид экрана глазами; `ci-ok`. Сколько идёт принятый `--web` и открывает ли он браузер сам —
  неизвестно (shortcut в коде, предел 2 минуты).
