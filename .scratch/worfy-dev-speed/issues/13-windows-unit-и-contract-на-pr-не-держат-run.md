# 13: Job-ы `windows` (unit и contract test-ы на Windows) не держат code run PR дольше 12 min

Type: task
Status: claimed 2026-12-13T00:29Z
Blocked by: —
Source: [Ticket 10](10-повторный-замер.md), «Итог», метрика «Медиана wall time code run-а CI на PR» (17.4 min при цели
≤ 15 min) и «Job, который чаще всего critical path» (`windows`, 185 из 365); [spec.md](../spec.md), «Цель и числа»

Кто: агент. Глубина review — `medium`. Платформенный PR (workflow CI): Windows verdict до merge (ADR-0056).

## Что сделать

Замер Ticket-а 10 (окно 2026-11-30 … 12-07): медиана code run-а CI на PR — 17.4 min, цель ≤ 15 min. Critical path чаще
всего — семейство `windows` (185 из 365 code run-ов): job-ы `windows (<i>/3) / full-suite` и `windows (harness-scripts
<i>/2) / full-suite` из `.github/workflows/windows-tests.yml`, то есть unit и contract test-ы на Windows. Не `windows-e2e`:
его самый долгий shard — 9.4 min, конец последнего shard-а — 10.2 min от старта run-а. Пример — PR run 47091514478
(2026-12-03): `windows (harness-scripts 1/2)` 15.4 min, `(harness-scripts 2/2)` 11.7 min, `windows (<i>/3)` 5.7–8.4 min,
`windows-e2e (1/1)` 7.6 min, `macos-e2e (1/1)` 7.8 min. Job shell test-ов Harness на PR запускает свою часть всех shell
test-ов, когда список PR содержит хоть один файл `test/contract/harness-scripts-<n>.test.ts` (шапка `windows-tests.yml`,
шаг «Run the unit and contract suite»).

1. **Замер по job-у.** По code run-ам PR окна, где critical path — `windows`: какой job кончился последним (полное имя),
   сколько из его времени — очередь, установка (checkout, `pnpm install`, Electron) и test-ы. Таблица — в «Итог».
2. **Сократить тот job, что держит.** Вариант (а), без потери покрытия: больше частей shell test-ов, поделённых по
   измеренному времени (`test/harness-scripts-suite.ts`, `MEASURED`), так, чтобы run просил не больше 20 Linux и
   Windows job-ов (шапка `ci.yml`: общий предел 20). Вариант (б): на PR — только shell test-ы изменённых скриптов
   Harness, полный набор — на push в `main`; (б) меняет покрытие PR на Windows — перед ним вопрос владельцу с ценой
   (сколько регрессий станут красным `main`, а не красным PR). Выбор и числа — в «Итог».
3. Шапки `ci.yml` и `windows-tests.yml`; feature page о job-ах CI, если она называет части shell test-ов.

## Где в коде

- `.github/workflows/windows-tests.yml` (шаг «Run the unit and contract suite, or a part of it», `HARNESS_SCRIPTS`),
  `.github/workflows/ci.yml` (job `windows`, шапка)
- `test/harness-shell-tests.ts`, `test/harness-scripts-suite.ts`
- `scripts/ci-scope.mjs`, `scripts/affected-tests.mjs`, `scripts/windows-test-list.mjs`
- `test/contract/ci-workflow.test.ts`, `test/contract/ci-scope-e2e.test.ts`
- `docs/features/gate-and-github.md`

## Готово, когда

- [ ] Таблица п. 1 в «Итог»: job, очередь, установка, test-ы — по code run-ам окна Ticket-а 10 с critical path `windows`.
- [ ] `test/contract/ci-workflow.test.ts`: каждый shell test Harness по-прежнему идёт ровно в одном job-е; run просит не
      больше 20 Linux и Windows job-ов — красный до правки там, где правка меняет число частей, exit 0 после.
- [ ] Самый долгий job семейства `windows` на PR — медиана ≤ 12 min по 20 code run-ам PR после merge (`node
      scripts/dev-speed.mjs` или выборка run-ов); число в «Итог».
- [ ] `pnpm lint`, `pnpm typecheck`, `pnpm test` — exit 0; `ci-ok` зелёный на head PR, включая Windows verdict.

## Итог
