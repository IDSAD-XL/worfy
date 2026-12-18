# 15: Приложение даёт факты блока статуса и ставит `WORFY_STATUS_BY_APP=1` только запуску Orchestrator-а

Type: task
Status: claimed 2026-12-18T01:19Z
Blocked by: 14
Source: [spec.md](../spec.md), «Решения владельца», 2; «Решено при нарезке» (как Harness знает, что он в приложении);
«Claude Code и Codex»; критик, возражение 2

Кто: агент. Глубина review — `medium`.

## Что происходит

Номера строк — по main `7d0ffa795`.

- После Ticket-а 14 hub Orchestrator-ов строит блок, если ему дали `statusByApp` и `statusFacts`. В приложении их
  никто не даёт: hub создаёт `src/main/agent/app-orchestrators.ts` (`new AppOrchestrators`, `:133`).
- Факты лежат в main: Stage Ticket-ов — `stageHub` (`src/main/ipc/pipeline.ts:37`), Epic Wave — `waveEpic`
  (`OrchestratorDeps`, `src/main/agent/orchestrator.ts:212-217`), открытые вопросы и запросы permission — Needs you
  (`src/shared/asks/asks.ts`).
- Блок приложение строит только для Orchestrator-а. Обычная Session на Session Node и запуск по расписанию
  (`src/main/agent/app-node-sessions.ts`, `src/main/schedules/run.ts`) получают ту же часть правил `orchestrator`
  (`harness/hooks/inject-rules.mjs:27-29`), но блок им никто не строит. Поэтому переменная — только у
  Orchestrator-а, не в `guardVariables` (`src/main/vendors/session.ts:37-42`), которую получает каждая Session.
- Запуск Orchestrator-а уже помечен: `launch` несёт `orchestrator: true` (`orchestrator.ts:831-834`). В старт
  процесса эта метка попадает в `src/main/agent/session.ts:762`, рядом — окружение запуска (`approvalStart`,
  `:1107-1148`; поле `SessionStart.environment`, `src/main/vendors/session.ts:171-174`, которое читают обе Vendor-ы:
  `src/main/vendors/claude/options.ts:928`, `src/main/vendors/codex/session.ts:977`).
- Feature page Orchestrator-а: `docs/features/sessions.md:609-610` («the last status block of its answers») и
  `:624-625` (Codex).

## Что делаем

1. **`app-orchestrators.ts`** даёт hub-у `statusByApp: true` и `statusFacts(projectId)`: строка `epic-status` Epic-а
   из `stageHub` и Epic Wave, открытые Ask-и этой Session, `Waits: owner` Ticket-ов Epic-а, следующий Ticket.
2. **`src/main/agent/session.ts`**: константа `STATUS_BY_APP_VARIABLE = 'WORFY_STATUS_BY_APP'`. Когда
   `launch.orchestrator === true`, `environment` старта процесса получает `WORFY_STATUS_BY_APP=1` вместе с окружением
   `approvalStart` (Autopilot-ный Orchestrator — тоже). Любой другой запуск — без неё. Комментарий называет договор:
   «worfy builds the status block of this Session; the Harness rules do not ask the model for it
   (harness/hooks/inject-rules.mjs)». `guardVariables` не меняется.
3. **Feature page** `docs/features/sessions.md`: Orchestrator Node показывает блок, который строит worfy (откуда
   каждая строка); обычная Session, запуск по расписанию, Session вне worfy и старый transcript — блок из ответа
   модели.

Границы: правила Harness не меняются — модель ещё пишет блок, приложение его не читает. Убирает требование Ticket 16.

## Готово, когда

- [ ] Contract test `app-orchestrators.test.ts`: Orchestrator с Epic-ом Wave, одним открытым вопросом и Ticket-ом
      `Waits: owner` — Node показывает Stage этого Epic-а, `Waiting` с вопросом.
- [ ] Contract test: изменение Stage в `stageHub` обновляет блок без ответа модели.
- [ ] Contract test `status-by-app-env.test.ts`: старт Orchestrator-а (attended и unattended, Claude Code и Codex)
      несёт `WORFY_STATUS_BY_APP=1`; у unattended — вместе с окружением прогона.
- [ ] Contract test: обычная Session на Session Node и запуск по расписанию её **не** получают; `guardVariables`
      её не возвращает.
- [ ] Mutant: переменная в `guardVariables` вместо старта Orchestrator-а — test обычной Session красный; переменная
      убрана — test Orchestrator-а красный.
- [ ] `docs/features/sessions.md` называет, откуда строки блока и где блок по-прежнему пишет модель.
- [ ] `pnpm lint`, `pnpm typecheck` — exit 0; `ci-ok` зелёный на head PR.
- [ ] (вручную) На Mac владельца: Orchestrator Wave показывает Stage Epic-а и `Waiting` с открытым вопросом до
      ответа модели.

## Тесты

- `test/contract/app-orchestrators.test.ts` — критерии 1–2.
- `test/contract/status-by-app-env.test.ts` (новый) — критерии 3–5.
- Брифу — `test/contract/app-orchestrators.test.ts`, `test/contract/app-orchestrators-continue.test.ts`,
  `test/contract/app-orchestrators-pause.test.ts`, `test/contract/app-orchestrators-account.test.ts`,
  `test/contract/orchestrator.test.ts`, `test/contract/status-by-app-env.test.ts`, `test/contract/codex-session.test.ts`,
  `test/unit/agent-options.test.ts`, и test-ы `src/main/agent/session.ts` (найти по импорту: `grep -l "agent/session'" test`).

## Где в коде

- `src/main/agent/app-orchestrators.ts` — создание hub-а (`:133`)
- `src/main/agent/session.ts` — старт процесса (`:762`, `approvalStart` `:1107-1148`)
- `test/contract/app-orchestrators.test.ts`
- `test/contract/status-by-app-env.test.ts` (новый)
- `docs/features/sessions.md` — Orchestrator (`:609-625`)
