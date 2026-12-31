# 624: проверка старта знает обычную скорость macOS runner-а

Type: task
Status: done 2026-12-31T10:21Z
Blocked by: None — can start immediately
Source: CI run 52941163277, 2026-12-31: `epic-frame.spec.ts` красный на runner-е, который вдвое медленнее обычного; «отдельный Ticket» из «Итога» worfy-polish 399

Глубина review — `low`.

## Что делаем

Test старта большого Project-а измеряет скорость runner-а окном без кода worfy (probe window), но на macOS её не с чем было сравнить. Записать обычное время probe window на macOS, чтобы медленный runner не выглядел как медленная worfy.

## Готово, когда

- [x] Обычное время записано по log-ам зелёных job-ов, и правило проверено на каждом из них: обычный старт проходит, вдвое более медленная worfy — нет.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/e2e-start-budget.test.ts` exit 0 · mac - · 1a0e644fc3285d38a4efa399e7a08510fff08b58

## Где в коде

- `test/e2e/runner-reference-start.ts`, `test/unit/e2e-start-budget.test.ts`

## Итог

- 21 зелёный job `macos-e2e` за 2026-12-29..31: probe window 665–1589 ms, медиана 976. Старт Project-а с одним Ticket-ом — 1.36–1.95 от него.
- Красный job: probe window 1825 и 1821 ms, это 1.87 обычного. С этой поправкой предел старта — 4675 ms вместо 2500, измерено 2817 и 2578.
- Вдвое замедлившаяся worfy осталась бы красной во всех 23 случаях.
- Проверка сохраняет прежний недостаток: probe window из трёх стартов на macOS скачет, и при медленности около 1.5 предел меняется скачком.
