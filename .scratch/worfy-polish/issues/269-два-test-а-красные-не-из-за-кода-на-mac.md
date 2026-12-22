# 269 — Два test-а краснеют на Mac не из-за кода: окружение Orchestrator-а и предел времени под нагрузкой

Type: task
Status: claimed 2026-12-22T02:35Z
Branch: worfy-polish/269
Blocked by: —
Source: gate fast PR #3218, 2026-12-22.

Кто: агент. Глубина review — `low`.

## Что происходит

- `test/contract/status-by-app-env.test.ts:182` ждёт, что обычная Session стартует без `WORFY_STATUS_BY_APP`. Test
  наследует `process.env`, а worfy даёт эту переменную Orchestrator-у, и его shell передаёт её gate-у. Каждый gate fast,
  запущенный из Orchestrator-а, красный.
- `test/contract/masking-engine.test.ts:780` ждёт разбора миллиона знаков быстрее 500 мс, умноженных на коэффициент
  машины. Под нагрузкой двух gate сразу получилось 1667 мс при пределе 1500; отдельно test проходит.
- `test/unit/message-input-attach.test.tsx:246`, `:268` и `:299` (добавлено 2026-12-22): на origin/main 30244a222 при
  load average 70 файл красный в 2 прогонах из 3. Helper `attach` ждёт только chip-ы, а blob URL картинки поле создаёт
  позже, в эффекте.
- `test/contract/harness-dependency-cleanup.test.ts:393` (добавлено 2026-12-22, gate fast PR #3217): «Test timed out in
  45000ms».
- `test/contract/harness-evals.test.ts` (добавлено 2026-12-22, gate fast PR #3217): «Hook timed out in 30000ms».
- `test/unit/heavy-user-fixture.test.ts:66` (добавлено 2026-12-22, gate fast PR #3226): «Test timed out in 15000ms».

## Что делаем

1. Первый test убирает из своего окружения переменные, которыми worfy метит свои Session-ы, как это делает
   `test/contract/codex-parity.test.ts` (`MACHINE_VARIABLES`), лучше общим помощником.
2. Второй test проверяет то, что обещает его название, — линейный рост: время на N и на 2N знаков, а не предел в
   миллисекундах. Предел не поднимать.
3. Attachments: сначала проверить компонент. Если chip может остаться без картинки у пользователя, это дефект продукта,
   и правка там; если нет — test ждёт картинку.
4. Test-ы с истёкшим временем: найти, на что уходит время, и убрать лишнюю работу. Предел не поднимать. Если правка
   больше небольшой, факты — в «Итог».

## Готово, когда

- [ ] `WORFY_STATUS_BY_APP=1 WORFY_SESSION_KIND=product` в окружении — первый test зелёный; mutant, который даёт
      переменную обычной Session, по-прежнему красный.
- [ ] Mutant с квадратичным разбором — второй test красный; 10 прогонов подряд под нагрузкой — зелёные.
- [ ] gate fast зелёный; CI PR-а зелёный.
- [ ] Attachments: 10 прогонов подряд под нагрузкой зелёные; mutant, в котором картинка не появляется, красный.
- [ ] `harness-dependency-cleanup` и `heavy-user-fixture`: лишняя работа убрана, время до и после записано, пределы те же.

## Где в коде

- `test/contract/status-by-app-env.test.ts`
- `test/contract/masking-engine.test.ts`
- `test/unit/message-input-attach.test.tsx`
- `test/contract/harness-dependency-cleanup.test.ts`
- `test/contract/harness-evals.test.ts`
- `test/unit/heavy-user-fixture.test.ts`, `test/contract/perf/heavy-user.ts`
- `test/session-variables.ts` (новый общий помощник), `test/contract/codex-parity.test.ts`, `tsconfig.test.node.json`
