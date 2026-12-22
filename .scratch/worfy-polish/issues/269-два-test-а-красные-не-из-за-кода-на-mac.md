# 269 — Два test-а краснеют на Mac не из-за кода: окружение Orchestrator-а и предел времени под нагрузкой

Type: task
Status: open
Blocked by: —
Source: gate fast PR #3218, 2026-12-22.

Кто: агент. Глубина review — `low`.

## Что происходит

- `test/contract/status-by-app-env.test.ts:182` ждёт, что обычная Session стартует без `WORFY_STATUS_BY_APP`. Test
  наследует `process.env`, а worfy даёт эту переменную Orchestrator-у, и его shell передаёт её gate-у. Каждый gate fast,
  запущенный из Orchestrator-а, красный.
- `test/contract/masking-engine.test.ts:780` ждёт разбора миллиона знаков быстрее 500 мс, умноженных на коэффициент
  машины. Под нагрузкой двух gate сразу получилось 1667 мс при пределе 1500; отдельно test проходит.

## Что делаем

1. Первый test убирает из своего окружения переменные, которыми worfy метит свои Session-ы, как это делает
   `test/contract/codex-parity.test.ts` (`MACHINE_VARIABLES`), лучше общим помощником.
2. Второй test проверяет то, что обещает его название, — линейный рост: время на N и на 2N знаков, а не предел в
   миллисекундах. Предел не поднимать.

## Готово, когда

- [ ] `WORFY_STATUS_BY_APP=1 WORFY_SESSION_KIND=product` в окружении — первый test зелёный; mutant, который даёт
      переменную обычной Session, по-прежнему красный.
- [ ] Mutant с квадратичным разбором — второй test красный; 10 прогонов подряд под нагрузкой — зелёные.
- [ ] gate fast зелёный; CI PR-а зелёный.

## Где в коде

- `test/contract/status-by-app-env.test.ts`
- `test/contract/masking-engine.test.ts`
