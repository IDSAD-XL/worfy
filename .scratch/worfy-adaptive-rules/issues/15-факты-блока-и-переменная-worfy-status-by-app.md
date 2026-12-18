# 15: Приложение даёт факты блока статуса и ставит `WORFY_STATUS_BY_APP=1` Session-ам, которые запускает

Type: task
Status: open
Blocked by: 14
Source: [spec.md](../spec.md), «Решения владельца», 2; «Решено при нарезке» (как Harness знает, что он в приложении);
«Claude Code и Codex»

Кто: агент. Глубина review — `medium`.

## Что происходит

Номера строк — по main `7d0ffa795`.

- После Ticket-а 14 hub Orchestrator-ов строит блок, если ему дали `statusByApp` и `statusFacts`. В приложении их
  никто не даёт: hub создаёт `src/main/agent/app-orchestrators.ts` (`new AppOrchestrators`, `:133`).
- Факты лежат в main: Stage Ticket-ов — `stageHub` (`src/main/ipc/pipeline.ts:37`), Epic Wave — `waveEpic`
  (`OrchestratorDeps`, `src/main/agent/orchestrator.ts:212-217`), открытые вопросы и запросы permission — Needs you
  (`src/shared/asks/asks.ts`).
- Общей переменной «Session запущена приложением worfy» нет. Переменные hook-ов Harness обе Vendor-ы получают из
  одной функции `guardVariables` (`src/main/vendors/session.ts:37-42`; вызовы — `src/main/vendors/claude/options.ts:925`,
  `src/main/vendors/codex/session.ts:980`).
- Feature page Orchestrator-а: `docs/features/sessions.md:609-610` («the last status block of its answers») и
  `:624-625` (Codex).

## Что делаем

1. **`app-orchestrators.ts`** даёт hub-у `statusByApp: true` и `statusFacts(projectId)`: строка `epic-status` Epic-а
   из `stageHub` и Epic Wave, открытые Ask-и этой Session, `Waits: owner` Ticket-ов Epic-а, следующий Ticket.
2. **`src/main/vendors/session.ts`**: константа `STATUS_BY_APP_VARIABLE = 'WORFY_STATUS_BY_APP'`; `guardVariables`
   добавляет `WORFY_STATUS_BY_APP=1` каждой Session-и, которую запускает приложение (Claude Code и Codex). Комментарий
   называет договор: «worfy builds the status block of this Session; the Harness rules do not ask the model for it
   (harness/hooks/inject-rules.mjs)». Session в терминале вне приложения переменную не получает.
3. **Feature page** `docs/features/sessions.md`: Orchestrator Node показывает блок, который строит worfy (откуда
   каждая строка); Session вне worfy и старый transcript — блок из ответа модели.

Границы: правила Harness не меняются — модель ещё пишет блок, приложение его не читает. Убирает требование Ticket 16.

## Готово, когда

- [ ] Contract test `app-orchestrators.test.ts`: Orchestrator с Epic-ом Wave, одним открытым вопросом и Ticket-ом
      `Waits: owner` — Node показывает Stage этого Epic-а, `Waiting` с вопросом.
- [ ] Contract test: изменение Stage в `stageHub` обновляет блок без ответа модели.
- [ ] Contract test (в `app-orchestrators.test.ts`): `guardVariables(false)` и `guardVariables(true)` несут
      `WORFY_STATUS_BY_APP=1`; `WORFY_UNATTENDED` — только у `true`. Test-ы окружения Vendor-ов
      (`test/contract/codex-session.test.ts`, `test/unit/agent-options.test.ts`) зелёные; если какой-то сравнивает
      окружение целиком, узкая правка ожидаемого списка допустима и названа в «Итог».
- [ ] Mutant: `guardVariables` без новой переменной — test красный.
- [ ] `docs/features/sessions.md` называет, откуда строки блока.
- [ ] `pnpm lint`, `pnpm typecheck` — exit 0; `ci-ok` зелёный на head PR.
- [ ] (вручную) На Mac владельца: Orchestrator Wave показывает Stage Epic-а и `Waiting` с открытым вопросом до
      ответа модели.

## Тесты

- `test/contract/app-orchestrators.test.ts` — критерии 1–4.
- Брифу — `test/contract/app-orchestrators.test.ts`, `test/contract/app-orchestrators-continue.test.ts`,
  `test/contract/app-orchestrators-pause.test.ts`, `test/contract/app-orchestrators-account.test.ts`,
  `test/contract/orchestrator.test.ts`, `test/contract/codex-session.test.ts`, `test/unit/agent-options.test.ts`,
  `test/contract/workflow-profile.test.ts`.

## Где в коде

- `src/main/agent/app-orchestrators.ts` — создание hub-а (`:133`)
- `src/main/vendors/session.ts` — `guardVariables` (`:37-42`)
- `test/contract/app-orchestrators.test.ts`
- `docs/features/sessions.md` — Orchestrator (`:609-625`)
