# 07: Limits по аккаунту — состояние, bridge status line, probe, ledger, ожидания, Plan preset

Type: task
Status: open
Blocked by: 03
Source: [spec.md](../spec.md), «Ticket-ы», 6; «Решения владельца», 1, 9; «Решения по реализации» («Limits»); «Решения по
test-ам», Seam 3; истории 22–24; «Волны», Wave 2; [заметка для Orchestrator-а](../../../docs/product/project-accounts/для-orchestrator-а-три-epic-а.md),
«ADR и Amendment-ы»; [где worfy считает папку Claude одной](../../../docs/product/project-accounts/research-где-worfy-считает-папку-claude-одной.md),
раздел 10

Кто: агент. Глубина review — `medium`.

## Что происходит

- Одно состояние Limits Claude — `<данные worfy>/limits.json` из `rate_limit_event` любой Session, status line и probe
  (`src/main/agent/limits.ts`); окна других Vendor-ов — в памяти.
- Bridge status line пишет один файл `statusline-limits.json` (`scripts/statusline-bridge.mjs`): bridge в другой папке
  смешал бы Limits аккаунтов.
- Probe — раз в 30 минут на `agentEnv()` (`src/main/vendors/claude/limits.ts`, `src/main/agent/limits-usage.ts`).
- Limits ledger делит окно на ответы всех папок (`src/main/usage/service.ts`, `src/main/usage/other-projects.ts`).
- Проверки перед вызовом и ожидания сброса смотрят одно состояние: `src/main/agent/limits-gate.ts`,
  `src/main/terminal-ai/limits-gate.ts`, `src/main/schedules/limits.ts`, `src/main/autopilot/limits-wait.ts`,
  `src/main/assistant/actions/limits-waits.ts`.
- Plan preset и бюджет Autopilot — на Machine (`src/main/ipc/plan-preset.ts`, `src/shared/settings/app-settings.ts`).

## Что строить

1. **Состояние Limits — по паре (Vendor, аккаунт).** Bridge status line пишет файл своего аккаунта: команда status line
   в `settings.json` каждой папки называет аккаунт. Probe — на каждый аккаунт, которым пользуется открытый Project.
2. **Limits ledger** делит окно аккаунта только на ответы его папки.
3. **Ожидания и проверки** (Session, Terminal AI, Schedules, Autopilot, Assistant) смотрят окно аккаунта Project-а.
   Plan preset и бюджет Autopilot в долях окна — на аккаунт. Eco mode остаётся настройкой Project-а.
4. **Интерфейс Limits**: со вторым аккаунтом — строка на аккаунт; с одним — как сейчас.
5. worfy никогда сам не переводит Project на другой аккаунт, когда окно кончилось (решение владельца 1).
6. **ADR.** Датированный Amendment ADR-0118, п. 6: порог Limits считается долей окна аккаунта Project-а. Датированный
   Amendment ADR-0005 — если состояние Limits становится новым хранилищем на аккаунт (файл на аккаунт в папке данных
   worfy).

## Где в коде

- `src/main/agent/limits.ts`, `src/main/agent/limits-usage.ts`, `src/main/vendors/claude/limits.ts`,
  `src/main/vendors/codex/limits.ts`
- `scripts/statusline-bridge.mjs`, `src/main/harness/status-line-app.ts`, `src/main/first-run/actions.ts` — команда status
  line с аккаунтом
- `src/main/usage/service.ts`, `src/main/usage/other-projects.ts`
- `src/main/agent/limits-gate.ts`, `src/main/terminal-ai/limits-gate.ts`, `src/main/schedules/limits.ts`,
  `src/main/autopilot/limits-wait.ts`, `src/main/assistant/actions/limits-waits.ts`
- `src/main/ipc/plan-preset.ts`, `src/shared/settings/app-settings.ts`
- `src/renderer/settings/PlanSection.tsx` и вид Limits — строка на аккаунт
- `docs/adr/0118-schedules.md`, `docs/adr/0005-worfy-own-state-inventory.md` — датированные Amendment-ы
- `test/unit/` и `test/contract/` — test-ы Limits по имени (`grep -l limits`), новые случаи рядом

## Test-ы

- Contract (Seam 3): события лимитов от двух аккаунтов не смешиваются; ожидание Autopilot смотрит окно аккаунта
  Project-а; bridge двух папок пишет два файла.
- Unit: ledger делит окно аккаунта на ответы его папки; Plan preset на аккаунт.
- Fixture-ы — только с вымышленными аккаунтами домена `example.com`.
- Брифу — все unit и contract test-ы модулей, которые Ticket трогает.

## Готово, когда

- [ ] Contract test: Limits двух аккаунтов не смешиваются; ожидание Autopilot — по окну аккаунта Project-а.
- [ ] Limits показываются строкой на аккаунт со вторым аккаунтом; с одним — без изменений.
- [ ] Датированный Amendment ADR-0118, п. 6 влит (и ADR-0005, если появилось хранилище на аккаунт).
- [ ] `pnpm lint`, `pnpm typecheck`, `pnpm test` — exit 0; `ci-ok` зелёный на head PR.
