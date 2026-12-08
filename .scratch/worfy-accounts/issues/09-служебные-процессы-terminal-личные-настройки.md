# 09: Служебные процессы, Terminal и личные настройки — через аккаунт Project-а

Type: task
Status: open
Blocked by: 08
Source: [spec.md](../spec.md), «Ticket-ы», 8; «Решения владельца», 15, 21; «Решения советника без владельца», 3;
«Решения по реализации» («Запуск и сверка», «Чтение папок», «MCP в этом Epic-е»); истории 27, 29–31, 40; «Волны», Wave 5;
[заметка для Orchestrator-а](../../../docs/product/project-accounts/для-orchestrator-а-три-epic-а.md), «ADR и Amendment-ы»

Кто: агент. Глубина review — `high`.

## Что происходит

- Служебные процессы с текстом Project-а идут через аккаунт по умолчанию: narrator Product Session
  (`src/main/vendors/claude/narrator.ts`), Terminal AI (`src/main/terminal-ai/assist.ts`,
  `src/main/vendors/claude/terminal-ai.ts`; запасной процесс один на все Terminal-ы, ADR-0058), Code story
  (`src/main/stories/one-shot.ts`, `src/main/vendors/claude/one-shot.ts`), черновик Profile (`src/main/projects/connect.ts`),
  MCP inventory (`src/main/vendors/claude/mcp-inventory.ts`), проверка connector-ов claude.ai
  (`src/main/vendors/claude/connector-check.ts`, `src/main/assistant/sources/connector-check.ts`).
- Имена серверов Integration (`jira` или `jira-2`) считаются по набору аккаунта по умолчанию (`integrationServerNames`,
  `src/main/integrations/proxy.ts`).
- Assistant один на Machine и видит все Project-ы (`src/main/assistant/session/`, `src/main/vendors/claude/assistant-session.ts`).
- Terminal Project-а получает env shell-а (`src/main/terminal/pty.ts`, `src/main/ipc/terminal.ts`) без переменной
  папки аккаунта.
- Личные настройки worfy читает из `~/.claude` или по env самого worfy: model, effort и autoCompactWindow
  (`readUserModel`, `src/main/claude-home/user-model.ts:40`), plugin-ы и skills для списка Profile-а (`userExtensions`,
  `src/main/vendors/claude/options.ts:709`), раздел Claude memory (`src/main/claude-home/memory.ts:103`,
  `src/main/ipc/claude-memory.ts`) и запись в memory (`src/main/claude-home/memory-write.ts`). MCP-серверы Project-а из
  `.claude.json` (`src/main/vendors/claude/project-mcp.ts`) уже читаются по переданному env.

## Что строить

1. **Служебные процессы с текстом Project-а** — narrator, Terminal AI, Code story, черновик Profile, MCP inventory,
   проверка connector-ов — идут через аккаунт Project-а. Запасной процесс Terminal AI — свой на аккаунт.
2. **Имена серверов Integration** считаются по набору серверов аккаунта Project-а.
3. **Assistant** ходит аккаунтом из своих настроек (по умолчанию первым) и видит только Project-ы этого аккаунта; в
   его настройках сказано, каких Project-ов он не видит. First run — на первом аккаунте.
4. **Terminal Project-а** получает переменную папки его аккаунта (`CLAUDE_CONFIG_DIR`, `CODEX_HOME`), как сейчас
   получает env shell-а; у первого аккаунта переменной нет.
5. **Личные настройки** — из папки аккаунта Project-а: model, effort, autoCompactWindow, plugin-ы и skills для списка
   Profile-а, раздел Claude memory и запись в memory по действию человека.
6. **ADR.** Датированные Amendment-ы:
   - ADR-0058 — запасной процесс Terminal AI свой на аккаунт, а в ADR он «один на все Terminal-ы»;
   - ADR-0114 — Assistant идёт аккаунтом из своих настроек и видит только Project-ы этого аккаунта;
   - ADR-0117 — раздел Claude memory читает и пишет папку аккаунта Project-а;
   - ADR-0084 — `enabledPlugins` и skills для списка Profile-а читаются из папки аккаунта Project-а (п. 4 называет
     `~/.claude/settings.json` и `~/.claude/skills`).

## Где в коде

- `src/main/vendors/claude/narrator.ts`, `src/main/agent/narrator.ts`, `src/main/agent/app-narrator.ts`
- `src/main/terminal-ai/assist.ts`, `src/main/vendors/claude/terminal-ai.ts`
- `src/main/stories/one-shot.ts`, `src/main/vendors/claude/one-shot.ts`, `src/main/vendors/one-shot.ts`
- `src/main/projects/connect.ts` — черновик Profile
- `src/main/vendors/claude/mcp-inventory.ts`, `src/main/vendors/claude/connector-check.ts`,
  `src/main/assistant/sources/connector-check.ts`
- `src/main/integrations/proxy.ts` — `integrationServerNames`
- `src/main/assistant/session/`, `src/main/vendors/claude/assistant-session.ts`,
  `src/renderer/settings/AssistantSection.tsx` — аккаунт Assistant-а
- `src/main/terminal/pty.ts`, `src/main/ipc/terminal.ts` — переменная папки в env Terminal-а
- `src/main/claude-home/user-model.ts`, `src/main/vendors/claude/options.ts` (`:709`), `src/main/claude-home/memory.ts`,
  `src/main/claude-home/memory-write.ts`, `src/main/ipc/claude-memory.ts`
- `docs/adr/0058-terminal-ai-assist-process.md`, `docs/adr/0114-assistant-app-session.md`, `docs/adr/0117-claude-memory.md`,
  `docs/adr/0084-session-skills-and-plugins-by-profile-list.md` — датированные Amendment-ы
- `test/unit/integration-server-name.test.ts`, `test/contract/harness-plugin.test.ts` и test-ы модулей выше по имени
  (grep) — новые случаи рядом

## Test-ы

- Contract: narrator, Terminal AI, Code story, MCP inventory и проверка connector-ов стартуют с папкой аккаунта Project-а
  (fake SDK); запасной процесс Terminal AI свой на аккаунт; Terminal Project-а получает переменную папки.
- Contract: Assistant на втором аккаунте не видит Project-ов первого.
- Unit: имена серверов Integration по набору аккаунта Project-а; model, skills и memory читаются из папки аккаунта
  Project-а (две fixture-папки).
- Fixture-ы — только с вымышленными аккаунтами домена `example.com`.
- Брифу — все unit и contract test-ы модулей, которые Ticket трогает.

## Готово, когда

- [ ] Contract test: служебные процессы и Terminal Project-а идут с папкой его аккаунта.
- [ ] Contract test: Assistant видит только Project-ы своего аккаунта.
- [ ] Unit test: личные настройки и имена серверов Integration — по аккаунту Project-а.
- [ ] Датированные Amendment-ы ADR-0058, ADR-0114, ADR-0117, ADR-0084 влиты.
- [ ] `pnpm lint`, `pnpm typecheck`, `pnpm test` — exit 0; `ci-ok` зелёный на head PR.
