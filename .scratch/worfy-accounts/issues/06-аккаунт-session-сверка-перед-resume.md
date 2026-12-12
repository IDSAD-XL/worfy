# 06: Аккаунт Session — запись рядом с Vendor-ом, сверка перед `resume`, только чтение и New session

Type: task
Status: done 2026-12-09T11:43Z
PR: #2846
Branch: worfy-accounts/06
Blocked by: 03, 05
Source: [spec.md](../spec.md), «Ticket-ы», 5; «Решения владельца», 6, 7; «Решения советника без владельца», 11;
«Решения по реализации» («Модель и хранение», «Запуск и сверка»); «Решения по test-ам», Seam 1; истории 11, 12, 14, 15;
«Волны», Wave 3; критик, возражение 1; [заметка для Orchestrator-а](../../../docs/product/project-accounts/для-orchestrator-а-три-epic-а.md),
«ADR и Amendment-ы»

Кто: агент. Глубина review — `high`: решение трудно отменить.

## Что происходит

- Session помнит только свой Vendor (ADR-0095); env процесса строится заново на каждом старте Session.
- `data` Node-а Orchestrator-а несёт только `sessionId`, `costUsd` и `vendor`
  (`docs/adr/0108-work-continues-after-a-restart-of-worfy.md:74`; тип — `src/shared/ipc/orchestrator.ts`).
- События journal Autopilot `run-started` и `wave-started` перечислены в `docs/adr/0092-run-history.md:28-29`; пишет их
  `src/main/autopilot/journal.ts`.
- Аккаунт Project-а — Ticket 05; модель Vendor account и отпечаток входа — Ticket 03.

## Что строить

1. **Запись аккаунта Session** — id аккаунта и отпечаток входа рядом с Vendor-ом: в данных Session Node-а и Node-а
   Orchestrator-а, в списке живых Session-ов Project-а, в событиях `run-started` и `wave-started` journal Autopilot, в
   записи scheduled run. Session, найденная в папке аккаунта (терминал, Claude desktop), получает аккаунт этой папки.
2. **Аккаунт берётся из записи Session**, а не перечитывается из настроек Project-а: env строится заново на каждом
   процессе (сбой, Restart MCP, переход между attended и unattended).
3. **Сверка перед каждым `resume`**: аккаунт записи против аккаунта Project-а. Не совпало: Session Node — только чтение
   и New session (пустая); Orchestrator и Autopilot — новая Session, как при смене Vendor-а (ADR-0095). Fork from here
   между аккаунтами нет. Разговоры не копируются.
4. **ADR.**
   - Новый ADR «аккаунт на Project, записан у Session, сверка перед `resume`», дополняющий ADR-0095 (номер —
     `preflight`), и датированный Amendment-указатель в ADR-0095 (решение советника 11).
   - Датированный Amendment ADR-0108: в `data` Node-а Orchestrator-а теперь ещё id аккаунта и отпечаток входа (ADR говорит
     «только `sessionId`, `costUsd` и `vendor`», строка 74).
   - Датированный Amendment ADR-0092: события `run-started` и `wave-started` получают аккаунт (поля событий — строки
     28–29).

## Где в коде

- `src/shared/ipc/orchestrator.ts`, `src/main/agent/orchestrator.ts`, `src/main/agent/app-orchestrators.ts` — `data`
  Node-а Orchestrator-а, новая Session при несовпадении
- `src/shared/layout/types.ts` — `data` Session Node-а
- `src/main/agent/app-node-sessions.ts`, `src/main/agent/resume.ts` — сверка перед `resume`, только чтение и New session
- `src/shared/agent/live-sessions.ts`, `src/main/agent/live-sessions.ts` — список живых Session-ов
- `src/main/autopilot/journal.ts` — `run-started`, `wave-started`
- `src/main/schedules/store.ts`, `src/main/schedules/run.ts` — запись scheduled run (согласие Schedule-а не трогать —
  Ticket 05, открытый вопрос)
- `src/main/vendors/claude/fork-copy.ts` — Fork from here между аккаунтами отказан
- `docs/adr/` — новый ADR; датированные Amendment-ы в `docs/adr/0095-orchestrator-node-keeps-its-vendor.md`,
  `docs/adr/0108-work-continues-after-a-restart-of-worfy.md`, `docs/adr/0092-run-history.md`
- `test/contract/app-orchestrators*.test.ts`, `test/contract/live-sessions.test.ts`,
  `test/contract/autopilot-journal.test.ts`, `test/contract/session-fork*.test.ts`, `test/unit/resume-rule.test.ts`,
  `test/unit/live-sessions.test.ts`, `test/unit/autopilot-journal.test.ts` — новые случаи рядом с существующими

## Test-ы

- Contract (Seam 1) с fake Agent SDK: `resume` Session с другим аккаунтом в записи отказан, Session Node — только
  чтение; Orchestrator начинает новую Session; аккаунт берётся из записи Session, а не из настроек Project-а, при
  Restart MCP.
- Contract: события `run-started` и `wave-started` несут аккаунт; запись scheduled run несёт аккаунт.
- Unit: правило Resume с аккаунтом; Fork from here между аккаунтами отказан.
- Fixture-ы — только с вымышленными аккаунтами домена `example.com`; отпечаток — хэш.
- Брифу — все unit и contract test-ы модулей, которые Ticket трогает.

## Готово, когда

- [ ] Contract test: `resume` с другим аккаунтом отказан; Orchestrator — новая Session; аккаунт из записи Session.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/node-sessions-account.test.ts test/contract/app-orchestrators-account.test.ts test/unit/resume-rule.test.ts` exit 0 · mac - · 7c3d2deeb156083e63d6c2d8c983c8d24f46bd75
  - evidence: review pass · PR #2846 · - - · 0f1a2fa78f36f317f75eacc80bbe861be619f91e
- [ ] Аккаунт записан в данных Node-ов, живых Session-ах, journal Autopilot и записи scheduled run — test на каждое
      место.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/node-sessions-account.test.ts test/contract/app-orchestrators-account.test.ts test/unit/live-sessions.test.ts test/unit/autopilot-journal.test.ts test/contract/autopilot-journal.test.ts test/contract/autopilot-journal-account.test.ts test/unit/schedule-run-outcome.test.ts` exit 0 · mac - · 7c3d2deeb156083e63d6c2d8c983c8d24f46bd75
  - evidence: review pass · PR #2846 · - - · 0f1a2fa78f36f317f75eacc80bbe861be619f91e
- [ ] Новый ADR и датированные Amendment-ы ADR-0095, ADR-0108, ADR-0092 влиты.
  - evidence: commit pass · worfy-accounts/06: a Session records its Vendor account and is checked before every resume · - - · 7c3d2deeb156083e63d6c2d8c983c8d24f46bd75
  - evidence: review pass · PR #2846 · - - · 0f1a2fa78f36f317f75eacc80bbe861be619f91e
- [ ] `pnpm lint`, `pnpm typecheck`, `pnpm test` — exit 0; `ci-ok` зелёный на head PR.
  - evidence: ci-check pass · https://github.com/IDSAD-XL/worfy/actions/runs/48289212924/job/148268406964 · ci - · 0f1a2fa78f36f317f75eacc80bbe861be619f91e

## Итог

- **Запись** — `SessionAccount` (`account`, `signInFingerprint`) в `src/shared/vendors/account.ts`, плоскими полями рядом
  с `vendor`: `sessionAccountFields`, `sessionAccountPatch`, `readSessionAccount`. Места: `data` Session Node-а
  (`worfySessionNodeDataSchema`, `src/shared/ipc/sessions.ts`, а не `src/shared/layout/types.ts`) и Node-а
  Orchestrator-а (`orchestratorDataSchema`), запись `live-sessions.json`, `run-started` и `wave-started` journal
  (`src/shared/autopilot/journal.ts`; поле, которое не читается, отбрасывается, не строка), строка scheduled run
  (`scheduledRunSchema`, `src/shared/schedules/schedule.ts`). Запись без аккаунта — первый аккаунт Vendor-а.
- **Аккаунт Project-а** — `appSessionAccount` (`src/main/agent/project-limits.ts`): аккаунт из `vendorAccounts` Ticket-а
  05 и отпечаток его входа из хранилища Ticket-а 03 (`sessionAccountOf`), второго хранилища нет. Подключён в
  `app-node-sessions.ts` и `app-orchestrators.ts`; без этой зависимости ничего не пишется и не сверяется.
- **Процессы Session** — аккаунт в `SessionLaunch.account` → `SessionStart.account`; Restart, сбой и переход между
  attended и unattended (`becomeAttended`) берут его из записи. Env процесса из него строит Ticket 08.
- **Сверка** — `sameSessionAccount`: id равны, отпечатки равны, когда известны оба. Правило Resume
  (`src/main/agent/resume.ts`) отказывает с причиной `account`, «Started under another account»; аккаунт записи — из
  `data` Node-а, иначе из папки аккаунта, где лежит transcript (поле `account` истории Ticket-а 02). Session Node:
  Resume, Start, Continue и `resumable` отказаны; Fork from here — `A Session of another account cannot be forked`;
  продолжение scheduled run после перезапуска отказано и кончается Interrupted. Orchestrator: `take` = другой Vendor
  или другой аккаунт → `leaveSession`, Node держит прежние данные до первого `init`; Autopilot ждёт Orchestrator под
  аккаунтом Project-а (`runsUnder`).
- **ADR** — ADR-0125; Amendment-ы 2026-12-09 в ADR-0095, ADR-0108 (п. 11), ADR-0092 (п. 2). Страницы: `sessions.md`,
  `autopilot.md`, `schedules.md`, `storage-and-diagnostics.md` (только английские, ADR-0088).
- **Не сделано**: на read-only Node нет своей кнопки New session — отказ виден строкой проблемы Node-а, New session —
  в sidebar. `src/main/schedules/store.ts` и `src/main/vendors/claude/fork-copy.ts` не менялись: отказ Fork стоит в
  `NodeSessions.fork` до копирования. Старая сборка на Linked machine причину `account` не знает.
