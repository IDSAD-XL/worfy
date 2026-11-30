# 07: Service и каналы учёта

Type: task
Status: done 2026-11-30T14:01Z
PR: #2437
Branch: worfy-limits-ledger/07
Blocked by: 02, 03, 04, 05, 06
Source: [spec.md](../spec.md), «Ticket-ы», 07; «Решения по реализации» («Service и каналы», «Калибровка по текущему
7-дневному окну», «Assistant», «Хранение и приватность»); «Риски» («Работа вне этой Machine», «Чтение транскриптов
дорого»); «Волны», Wave 3

Кто: агент. Глубина ревью — `medium`.

## Что происходит

- Модули Wave 2 считают по входу, но в приложении их никто не собирает: записи ответов (05, 06), срезы (03), потери
  cache (04), калибровка (02).
- Источники уже есть в main: readers Work track и Flight Recorder с кэшем в памяти, состояние Limits (`LimitsTracker`,
  `src/main/agent/limits.ts:83`), журналы Run-ов (`journalDir`, `src/main/autopilot/journal.ts:40`; доля Run-а
  `actual` в `run-stopped`, `src/shared/autopilot/journal.ts:672`), журнал Assistant-а (`appAssistantUsage`,
  `src/main/assistant/budget/ledger.ts`; вызовы с `usage` и `costUsd`, `src/shared/assistant/budget.ts:33-54`).
- Образец каналов — `src/shared/ipc/work-track.ts` и `src/main/ipc/work-track.ts`.

## Что строить

- `src/main/usage/service.ts`: собирает записи ответов этой Machine (readers, проход по чужим папкам, Codex), вызовы
  Assistant-а из `usage.json` (роль Assistant), `seven_day` из состояния Limits и журналы; отдаёт:
  - срезы и итог для периода, Run-а, Ticket-а или Session;
  - потери cache по причинам;
  - коэффициент `k` с разбросом, долю окна `U`, от которой он посчитан, и причину, если оценки нет;
  - для Run-а — факт журнала `actual` и «Not counted» (факт минус оценка).
- Каналы `src/shared/ipc/ledger.ts` (схемы) и `src/main/ipc/ledger.ts` (handlers), по образцу Work track.
- Ничего не пишется на диск (ADR-0092); результат держит кэш в памяти, как у Work track.

## Где в коде

- `src/main/usage/service.ts` (новый, имя — предложение)
- `src/shared/ipc/ledger.ts`, `src/main/ipc/ledger.ts` (новые, имена — предложение)
- регистрация handler-ов и preload — там же, где у Work track (`src/main/ipc/work-track.ts`, `src/preload/index.ts`)
- `test/contract/usage-service.test.ts` (новый, имя — предложение)

## Test-ы

- Contract test service-а на fixture-ах транскриптов, `limits.json`, `usage.json` и журнала Run-а во временных
  `CLAUDE_CONFIG_DIR` и `WORFY_DATA_DIR`: срезы периода с Assistant-ом; `k` и `U` в ответе; доля окна ниже порога —
  оценки нет и причина названа; Run — `actual` и «Not counted»; на диск ничего не записано (папка данных не изменилась).
- Сначала падающий test: красный до service-а, это пишется в «Итог».
- Без моделей и без сети.

## Готово, когда

- [ ] Канал учёта отдаёт срезы, потери cache, `k` с разбросом и `U` для периода, Run-а, Ticket-а и Session (contract
      test).
  - evidence: test-run pass · `pnpm test test/contract/usage-service.test.ts` exit 0 (red before the service: the import failed) · mac - · 20b1f39d8
  - evidence: test-run pass · pnpm test test/contract/usage-service.test.ts exit 0, 22/22 (Bindings, hand Wave, per-Run marks; 8 new tests red on round 1) · mac - · 14b5afbd1
  - evidence: test-run pass · pnpm test test/contract/usage-service.test.ts exit 0, 25/25 (Wave parent, hand-bound Codex Subagent, 8-day keep) · mac - · bd914d753
  - evidence: review pass · PR #2437 · - - · c73dfdb1a9261ebdc8207a64b6ce68c3156de3a8
- [ ] Вызовы Assistant-а из `usage.json` — роль Assistant; Run — `actual` журнала и «Not counted».
  - evidence: test-run pass · `pnpm test test/contract/usage-service.test.ts test/unit/usage-ledger.test.ts test/unit/assistant-usage-ledger.test.ts` exit 0 · mac - · 20b1f39d8
  - evidence: test-run pass · pnpm test test/contract/usage-service.test.ts exit 0 (Codex Run and partly counted Run: estimate and Not counted null) · mac - · 14b5afbd1
  - evidence: test-run pass · pnpm test test/contract/usage-service.test.ts exit 0 (Claude Run without run-stopped keeps its estimate; Codex Run none; Not counted only with a whole actual) · mac - · bd914d753
  - evidence: review pass · PR #2437 · - - · c73dfdb1a9261ebdc8207a64b6ce68c3156de3a8
- [ ] Учёт ничего не пишет на диск (contract test).
  - evidence: test-run pass · `pnpm test test/contract/usage-service.test.ts` exit 0 (data folder and Claude home unchanged) · mac - · 20b1f39d8
  - evidence: test-run pass · pnpm test test/contract/usage-service.test.ts exit 0 (data folder and Claude home unchanged) · mac - · 14b5afbd1
  - evidence: test-run pass · pnpm test test/contract/usage-service.test.ts exit 0 (data folder and Claude home unchanged) · mac - · bd914d753
  - evidence: review pass · PR #2437 · - - · c73dfdb1a9261ebdc8207a64b6ce68c3156de3a8
- [ ] `pnpm lint`, `pnpm typecheck`, `pnpm test` — exit 0; `ci-ok` зелёный на head PR.
  - evidence: gate pass · `gate fast` exit 0 · mac - · 20b1f39d8
  - evidence: gate pass · gate fast exit 0 · mac - · 14b5afbd1
  - evidence: gate pass · gate fast exit 0 · mac - · bd914d753
  - evidence: ci-check pass · https://github.com/IDSAD-XL/worfy/actions/runs/46414474504/job/141839546367 · ci - · c73dfdb1a9261ebdc8207a64b6ce68c3156de3a8

## Итог

- **Service.** `LedgerService.read(projectId, scope)` (`src/main/usage/service.ts`) для четырёх scope-ов: период Work
  track (`{ kind, start }`, как у `workTrack.read`), Run, Ticket (`<epic>/<NN>`) в периоде, Session в периоде. Ответ —
  срезы и итог `buildLedger` (Ticket 03), потери cache по причинам (`cacheLosses` Ticket-а 04, каждая беседа — Session
  или Subagent — отдельно, строки `limits-hit` и `resumed` журналов Run-ов идут причиной «ожидание Limits»),
  калибровка (`estimateShare` Ticket-а 02: `k`, `low`, `high`, `U`, начало окна, `W`; без оценки — `reason` и текст
  `REASONS`), доля итога `k × вес`; для Run-а — `actual` журнала, оценка и «Not counted» = `actual` минус оценка
  (может быть отрицательным, если оценка выше). Долю строки renderer считает сам: `k` × вес строки.
- **Источники.** Ответы и факты Work track Project-а (`readProjectTranscripts`, кэш разборов приложения); журналы
  Run-ов с их транскриптами (`readRunTranscripts`) — законченный Run держится в памяти по размеру и mtime журнала;
  чужие папки (`readOtherProjectsUsage`, Ticket 05); живые ответы Codex (`src/main/usage/live.ts`, в памяти, неделя
  и день запаса); `usage.json` Assistant-а; `seven_day` из `limits.json`. Оба файла читаются без записи: файл, который
  не разбирается, не откладывается (это дело `LimitsTracker` и `AssistantUsageLedger`). Факты Work track получают
  факты Wave-ов Run-ов и их как родителей (`journalRunFacts` и `withWaveParents`, теперь общие с `WorkTrackService`).
- **`W` калибровки** — Claude-ответы этой Machine от начала окна до `receivedAt`: этого Project-а (отдельное чтение с
  начала окна), чужих папок и вызовы Assistant-а (`costUsd`). Codex веса не имеет (решение spec-а). Чужие папки
  читаются один раз, с начала окна (spec, «Чтение транскриптов дорого»); строка «Other Projects on this Machine»
  периода берёт из них то, что попало в период.
- **Замечания ревью Ticket-ов 02–06.** (a) Codex: `CodexServerOptions.usage` — каждый ответ Session-а уходит с её
  папкой в `appLiveUsage` (`session.ts`, `appServerOptions`); service берёт ответы Session-ов, начатых в корне
  Project-а или под ним. История Codex (`HistoryPart.usage`) в срезы не идёт: суммы без времени ответа в период не
  положить. (b) Вызов wake-а считается во времени wake-а (`countedAt` из `src/shared/assistant/budget.ts`, теперь
  экспортирован), как на экране Assistant-а; для `W` — фактическое время вызова. (c) Session-ы Assistant-а и проверки
  источников идут с `persistSession: false` и транскриптов не пишут; на случай, если появятся, проход по чужим папкам
  пропускает их папки (`exclude`; test кладёт туда тяжёлый ответ — `k` не меняется). (d) Проход по чужим папкам
  сообщает о каждом нечитаемом файле или папке (`onUnreadable`); ответ несёт их число `calibration.unreadable`: `W`
  их не считает, и `k` тогда завышен.
- **Ticket и Session.** `buildLedger` получил фильтр `ticket` (Assistant, Orchestrator и чужие папки — не Ticket-а);
  потери cache Ticket-а — по тому же размещению (`ledgerPlacer`). Session — ответы этой Session.
- **Канал** `ledger.read` (`project`, `read`) — `src/shared/ipc/ledger.ts` (схемы) и `src/main/ipc/ledger.ts`
  (handler, сборка service-а приложения: Canvas с отметкой Orchestrator-а, состояние Autopilot, история Codex, папки
  Assistant-а). Handler-ы и preload находятся сами (`import.meta.glob`, общий bridge preload) — правок в
  `src/preload/index.ts` не нужно. Список `READ_CALLS` в `test/unit/link-access.test.ts` назвал новый канал.
- **Раунд 2 (ревью раунда 1 — REJECTED).** (1) Binding-и Canvas: `canvasBindings` (`src/main/usage/service.ts`)
  разрешает их так же, как Canvas — `resolveAgentBindings` перенесён в `src/shared/binding/agents.ts`, store renderer-а
  его реэкспортирует; канал даёт хранимые Binding-и, сигналы транскриптов (у Codex — из thread) и модель workflow.
  Session, привязанная к Ticket-у без Run-а, и Subagent-ы ручной Wave-ы (путь Ticket-а в задаче) теперь на своём
  Ticket-е, с раундом «rework · rejected» после REJECTED verifier-а. (2) Строки `limits-hit`/`resumed` идут только
  беседам Session-ов, в которые шли Wave-ы этого Run-а; ручная Session в ту же паузу — «простой». (3) Для Run-а
  Codex оценка и «Not counted» — null; для Run-а Claude без `actual` (в работе) или с `counted < waves` оценка есть,
  «Not counted» — null (уточнено в раунде 3: раунд 2 снимал оценку и у Run-а в работе). (4) Run вне периода отбрасывается по датам
  журнала до чтения транскриптов; журнал держится в памяти отдельно от транскриптов. (5) Живые записи Codex
  сливаются по id (`mergeById`); чужие папки читаются с начала окна. Фильтр живых записей по времени Run-а убран:
  `buildLedger` и потери cache и так берут только время Run-а (мутант был эквивалентным).
- **Не подключено.** Событие `mcp` (смена tools) service не читает: причина «tools-changed» здесь не возникает.
- **Красный test сначала.** `test/contract/usage-service.test.ts` без `service.ts` — красный (import не находит
  модуль). Раунд 2: 8 новых test-ов красные на service раунда 1 (Binding-и, ручная Wave, ожидание Limits, Codex
  Run, частичный Run, старый Run, чужие папки, двойная запись Codex); test 8 дней хранения убивает мутант 7 дней.
  Раунд 3: test-ы Run-а без `run-stopped` и частичного Run-а красные на service раунда 2; новые test-ы убивают
  мутанты «без Wave-родителей», «без фактов Run-а» (Subagent, начатый в Wave-е, отвечает после остановки Run-а),
  «без Subagent-ов с ручным Binding-ом» (Subagent Codex без транскрипта) и «хранение 7 дней». С service-ом — 25 из
  25, exit 0, и в часовых поясах UTC, UTC−8, UTC−12 и UTC+14.
- **Проверки.** `pnpm lint`, `pnpm typecheck` — exit 0; unit и contract test-ы затронутых модулей (39 файлов: usage,
  Codex, IPC, link-access, Work track, Flight Recorder, Binding-и, бюджет Assistant-а) — exit 0; gate fast — exit 0,
  `[gate] green`.
