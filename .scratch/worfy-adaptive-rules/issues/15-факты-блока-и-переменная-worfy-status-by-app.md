# 15: Приложение даёт факты блока статуса и ставит `WORFY_STATUS_BY_APP=1` только запуску Orchestrator-а

Type: task
Status: done 2026-12-18T13:44Z
PR: #3150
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
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/app-orchestrators.test.ts` exit 0 · mac - · 1cda639cca7de8cfa9096b164345da748ef6da2b
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/app-orchestrators.test.ts` exit 0 · mac - · 59bf0e8f83b98d75e77fff09021cb4bc7c25b6df
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/app-orchestrators.test.ts` exit 0 (Next = the lowest ready Ticket of the Epic; mutants ready.at(-1) and readyWave without the Epic exit 1) · mac - · db0f084bbb386aa2aa0734355810450c1f733b82
- [ ] Contract test: изменение Stage в `stageHub` обновляет блок без ответа модели.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/app-orchestrators.test.ts` exit 0 · mac - · 1cda639cca7de8cfa9096b164345da748ef6da2b
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/app-orchestrators.test.ts` exit 0 · mac - · 59bf0e8f83b98d75e77fff09021cb4bc7c25b6df
- [ ] Contract test `status-by-app-env.test.ts`: старт Orchestrator-а (attended и unattended, Claude Code и Codex)
      несёт `WORFY_STATUS_BY_APP=1`; у unattended — вместе с окружением прогона.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/status-by-app-env.test.ts` exit 0 · mac - · 1cda639cca7de8cfa9096b164345da748ef6da2b
- [ ] Contract test: обычная Session на Session Node и запуск по расписанию её **не** получают; `guardVariables`
      её не возвращает.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/status-by-app-env.test.ts` exit 0 · mac - · 1cda639cca7de8cfa9096b164345da748ef6da2b
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/status-by-app-env.test.ts` exit 0 (Claude Code on the SDK env of sessionEnv) · mac - · 59bf0e8f83b98d75e77fff09021cb4bc7c25b6df
- [ ] Mutant: переменная в `guardVariables` вместо старта Orchestrator-а — test обычной Session красный; переменная
      убрана — test Orchestrator-а красный.
  - evidence: test-run pass · mutant WORFY_STATUS_BY_APP in guardVariables instead of the Orchestrator start: `node scripts/vitest-electron.mjs test/contract/status-by-app-env.test.ts` exit 1 (plain Session on Codex and guardVariables red); mutant without the variable: exit 1 (Orchestrator red); restored exit 0 · mac - · 1cda639cca7de8cfa9096b164345da748ef6da2b
- [ ] `docs/features/sessions.md` называет, откуда строки блока и где блок по-прежнему пишет модель.
  - evidence: commit pass · worfy-adaptive-rules/15: the app gives the status block its facts; WORFY_STATUS_BY_APP=1 only on the Orchestrator launch (docs/features/sessions.md) · - - · 1cda639cca7de8cfa9096b164345da748ef6da2b
- [ ] `pnpm lint`, `pnpm typecheck` — exit 0; `ci-ok` зелёный на head PR.
  - evidence: ci-check pass · ci-ok, lint-typecheck, macos-e2e and windows-e2e 1-8 success on head 12a76e5 of #3150 · linux - · 12a76e5f65db2c239e8ad3fe1215dd9bdbaa55ed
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

## Итог

- `src/main/agent/session.ts` — константа `STATUS_BY_APP_VARIABLE = 'WORFY_STATUS_BY_APP'` и `startEnvironment()`: при
  `launch.orchestrator === true` окружение старта (`SessionStart.environment`) получает `WORFY_STATUS_BY_APP=1` поверх
  окружения `approvalStart` (Autopilot — `TMPDIR` и git-окружение прогона рядом). Policy прогона по-прежнему судит в
  окружении прогона без переменной. `guardVariables` не менялась. Решение Orchestrator-а 2026-12-18 (возражение 2
  критика) текст Ticket-а уже учитывал — отступления от него здесь нет.
- `src/main/agent/app-orchestrators.ts` — hub приложения создаётся с `statusByApp: true` и `statusFacts`; чистая
  `projectStatusFacts({ snapshot, waveEpic, requests })`:
  - Stage — Epic Wave (`runningEpic`), без прогона — единственный Epic с Ticket-ами в работе (не `queued` и не `done`);
    при Ticket-ах нескольких Epic-ов — `no epic in play`. Строка: `<epic> <done>/<всего> · NN <Stage по названию столбца
    Pipeline>[ (blocked)], …`.
  - Waiting — самый старый открытый вопрос или запрос permission Session-а Orchestrator-а (`question: …` /
    `permission: <tool>: <command>`), иначе первый Ticket Epic-а, который ждёт владельца по правилу `whoWaits`
    (`owner: Ticket 03`), иначе `nothing`.
  - Next — первый Ticket готовой Wave Epic-а (`readyWave`, как Autopilot): `ticket 04: <заголовок>`. Ticket-ы — из
    модели workflow (`workflowHub.model`), прочитанной после каждой смены Stage-й. Нет Epic-а, модели или готового
    Ticket-а — строки Next нет (review round 1).
  - Stage-и читаются из `stageHub.current(root)` (`src/main/ipc/pipeline.ts`) без запуска своего вычисления, как
    `src/main/claude-home/pulse.ts`: снимок есть, пока Project считает окно (sidebar, Pipeline, Ticket-ы на холсте). Без
    него Stage — `no epic in play` или только имя Epic-а Wave.
  - `ipc/pipeline.ts` грузится динамическим `import()` в `startOrchestrators()`, как `ipc/autopilot`: это модуль
    IPC-обработчиков, статический импорт тянул бы его во все test-ы `app-orchestrators.ts`. `stageHub.onChange` →
    `statusChanged` каждого Project-а.
  - Отступление: `ownerTicket` — номер Ticket-а без заголовка: в снимке Stage-й заголовков нет.
- Вне «Где в коде»:
  - `src/main/agent/orchestrator.ts` — публичный `statusChanged(projectId)`: блок строится заново без события
    Session-а (замечание reviewer-а Ticket-а 14; иначе критерий 2 не выполнить). `STATUS_EVENTS` дополнены
    `permission_request`, `question_request`, `permission_resolved`, `question_resolved`: при двух открытых запросах
    закрытие первого не меняет state Session-а, и без этих событий Waiting показывал бы уже закрытый вопрос. С review
    round 1 закреплено test-ом.
  - Test-ы, которые сравнивали окружение старта Orchestrator-а целиком, теперь ждут в нём и
    `WORFY_STATUS_BY_APP=1`: `test/contract/auto-approve-claude.test.ts` (5 мест, `ORCHESTRATOR_ENV`),
    `test/contract/autopilot-background.test.ts`, `test/contract/autopilot-wait.test.ts`,
    `test/contract/orchestrator-wave-epic.test.ts` (там это итоговый `env` опций SDK — подтверждение, что Claude Code
    получает переменную в окружении процесса). Ослаблений нет: прежние значения сравниваются так же целиком.
  - `test/contract/app-orchestrators.test.ts`, test «opens on Codex … without reading a transcript»: вместо
    `statusBlock: null` — блок, который построило приложение (`no epic in play` / `starting` / `nothing`); `model: null`
    и `thread/resume` проверяются как раньше.
- Побочный эффект на Codex: при непустом `environment` драйвер закрепляет переменные в shell-е команд
  (`codexPinned`: `HOME`/`USERPROFILE` и переменные старта через `shell_environment_policy.set`). Теперь так и у
  attended Orchestrator-а на Codex, и у unattended в Off: `HOME` закрепляется тем же значением, что у процесса
  app-server. Комментарии `src/main/vendors/codex/session.ts` об этом исправлены в review round 1 (файла нет в «Где в
  коде»; правка только комментариев).
- Feature page `docs/features/sessions.md`: откуда каждая строка блока Orchestrator-а, когда он строится заново,
  что Stage берётся из Stage-й, которые считает окно Project-а (без окна — `no epic in play` или только Epic прогона),
  откуда Next; обычная Session, запуск по расписанию, Session вне worfy и старый transcript — блок пишет модель.
  Фраза о Codex-Orchestrator-е («блок с первого ответа») исправлена.
- Test-ы: `test/contract/status-by-app-env.test.ts` (новый, 5: Orchestrator attended + unattended и обычная Session +
  запуск по расписанию на Claude Code и Codex, `guardVariables`); в `test/contract/app-orchestrators.test.ts` новый
  `describe` (4: Epic Wave + Next + вопрос + Ticket владельца + смена Stage без ответа модели; два открытых запроса;
  Epic без прогона и без готового Ticket-а; Next — младший готовый Ticket Epic-а, review round 2). На Claude Code `status-by-app-env` проверяет `env` опций SDK
  (`sessionOptions` → `sessionEnv`), а не только `QueryRequest.environment` (review round 1).
  Все test-ы модулей `session.ts`, `orchestrator.ts`, `app-orchestrators.ts` (по импорту) и названные в брифе —
  112 файлов, 2606 test-ов, exit 0 (review round 1).
- Мутанты (по одному, код восстановлен):
  - переменная в `guardVariables` вместо старта Orchestrator-а — `status-by-app-env.test.ts` exit 1: красные обычная
    Session на Codex, `guardVariables` и Orchestrator на Claude Code;
  - переменная убрана из старта Orchestrator-а — exit 1, красные test-ы Orchestrator-а на обеих Vendor-ах;
  - `stageHub.onChange` не вызывает `statusChanged` — `app-orchestrators.test.ts` exit 1, красные оба новых test-а;
  - открытые запросы Session-а не передаются в факты — exit 1, красный test с вопросом;
  - review round 1: `next` всегда `null` — `app-orchestrators.test.ts` exit 1 (test Epic-а Wave); Next из готовой Wave
    без учёта Epic-а — exit 1 (test без прогона); `STATUS_EVENTS` без четырёх событий запросов — exit 1 (test двух
    запросов); переменная в `sessionEnv` для каждой Session — `status-by-app-env.test.ts` exit 1 (обычная Session на
    Claude Code).
  - review round 2: новый test `projectStatusFacts` (в Epic-е готовы 03 и 05, 04 ждёт 03, 02 сделан; готовый 01 другого
    Epic-а) — Next `ticket 03`. Мутант `ready.at(-1)` — `app-orchestrators.test.ts` exit 1 (получен `ticket 05`);
    `readyWave` без Epic-а — exit 1 (получен `ticket 01`).
- e2e после красного windows-e2e: `test/e2e/orchestrator.spec.ts` ждёт построенный блок (Stage `no epic in play`, Now по
  ходу turn-ов, Waiting `nothing`) вместо блока модели и transcript-а; test длинного блока даёт четыре строки по 90
  символов через факты приложения (Epic и Ticket-ы Project-а через `pipeline.get`, Subagent и открытый вопрос fake
  agent-а). `card-api.spec.ts` ждёт `busy` вместо появления блока. Локально e2e не запускались (бриф запрещает).
- Токены: не известны.
