# 07: Limits по аккаунту — состояние, bridge status line, probe, ledger, ожидания, Plan preset

Type: task
Status: done 2026-12-09T09:21Z
PR: #2833
Branch: worfy-accounts/07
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
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/limits-accounts.test.ts` exit 0 · mac - · 26e0c0347978a8ae42d893450bc007dd128ebc90
  - evidence: review pass · PR #2833 · - - · 85000af768b232219790f1aaa9ccf6697bfb0630
- [ ] Limits показываются строкой на аккаунт со вторым аккаунтом; с одним — без изменений.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/limits-meter-accounts.test.tsx test/contract/limits-accounts.test.ts` exit 0 · mac - · 26e0c0347978a8ae42d893450bc007dd128ebc90
  - evidence: review pass · PR #2833 · - - · 85000af768b232219790f1aaa9ccf6697bfb0630
- [ ] Датированный Amendment ADR-0118, п. 6 влит (и ADR-0005, если появилось хранилище на аккаунт).
  - evidence: commit pass · worfy-accounts/07: the Limits of each Vendor account · - - · 26e0c0347978a8ae42d893450bc007dd128ebc90
  - evidence: review pass · PR #2833 · - - · 85000af768b232219790f1aaa9ccf6697bfb0630
- [ ] `pnpm lint`, `pnpm typecheck`, `pnpm test` — exit 0; `ci-ok` зелёный на head PR.
  - evidence: ci-check pass · https://github.com/IDSAD-XL/worfy/actions/runs/48257000327/job/148160818494 · ci - · 85000af768b232219790f1aaa9ccf6697bfb0630

## Итог

- **Состояние на аккаунт** — `LimitsByAccount` в `src/main/agent/limits.ts`: `LimitsTracker` на каждый Vendor account.
  Первый аккаунт Vendor-а (`claude-first`, `codex-first`) пишет, как прежде, `limits.json` и `statusline-limits.json`.
  Любой другой — `limits-<id>.json` и `statusline-limits-<id>.json` (`limitsFileOf`, `statuslineFileOf`; id другой формы
  файла не получает). `appLimits()` без аргумента — по-прежнему первый аккаунт. `rate_limit_event` Session-а уходит в
  аккаунт Project-а, в папке которого она идёт (`observe` с `appClaudeAccountOfCwd`).
- **Аккаунт Project-а** — `src/main/agent/project-limits.ts`. Читает `vendorAccounts` настроек Project-а через
  `readProjectVendorAccounts` и `projectVendorAccount` Ticket-а 05, своего reader-а нет. Через `appProjectLimits` читают
  окно ожидание Autopilot (`LimitsWait` с `projectId`), его forecast и бюджет, prepare, chat-confirm, Auto-continue
  Orchestrator-а, порог Schedule-а (`appKnownLimits(projectId)`) и проверки Assistant-а (ожидания Session-ов, закрытый
  список). Бюджет Autopilot (вкл., резерв) остаётся настройкой Machine: это доля, а окно берётся у аккаунта Project-а.
- **Bridge status line** — `--worfy-account <id>` сразу после пути скрипта (`.mjs` и `.sh`). Пишет файл аккаунта.
  E-mail и token не печатает. `withBridge`, `accountOfRest` и `limitsBridgeState` (`src/main/harness/status-line.ts`)
  считают папку подключённой, только если аккаунт в команде — её. «Set up…» строки «Limits from terminal» после того
  же согласия пишет команду в `settings.json` каждой существующей папки Claude-аккаунта (`accountSettingsFiles`).
- **Probe** — `AccountRefreshers` (`src/main/agent/limits-usage.ts`): `LimitsRefresher` на каждый аккаунт, кроме первого,
  которым пользуется хоть один Project Machine (`appAccountsInUse`). Запрос usage идёт с `CLAUDE_CONFIG_DIR` папки
  аккаунта (`claudeUsageReader(folder)`), опрос Codex — с `CODEX_HOME` (`codexAccountPoll`). `refreshAppUsage` с
  `projectId` обновляет окно аккаунта Project-а.
- **Limits ledger** — `UsageService` берёт окно аккаунта Project-а и папки только этого аккаунта (`homes` в
  `other-projects.ts`). Usage Assistant-а считается только в окне первого аккаунта.
- **Plan preset** — `AccountPlans` (`src/main/ipc/plan-preset.ts`): план аккаунта Project-а, в папке аккаунта. Apply
  отказывает, если пресет не совпадает с планом аккаунта Project-а. Settings → Plan называет аккаунт, когда у Claude
  Code их два и больше.
- **Вид Limits** — `limitSections` и `LimitsMeter`: со вторым аккаунтом — секция на аккаунт с меткой (`Claude Code ·
  Work`), e-mail не показывается; с одним аккаунтом на Vendor-а — как было.
- **ADR** — Amendment-ы 2026-12-09: ADR-0118 п. 6 (порог — доля окна аккаунта Project-а) и ADR-0005 (файлы на аккаунт).
- **Не переведены, до следующих Ticket-ов**: Terminal AI и Assistant (свой процесс на Machine, Ticket 09) читают окно
  первого аккаунта; Codex Session пишет окна в первый аккаунт, пока не идёт в `CODEX_HOME` аккаунта (Ticket 08);
  Auto-continue ручного хода (`src/main/ipc/auto-continue.ts`) смотрит окна всей Machine; строка «Limits from
  terminal» в Health check и форма миграции Harness смотрят только папку первого аккаунта.
