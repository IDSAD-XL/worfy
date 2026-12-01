# 02 — Budget кадра renderer-а при стриминге: e2e на heavy-user fixture

Type: task
Status: claimed 2026-12-01T19:35Z
Branch: worfy-perf/02
Blocked by: 01
Source: [spec.md](../spec.md), «Ticket-ы», строка 2; «Решения владельца», Q1 (часть 1) и Q2; «Решено Orchestrator-ом»
(«Как мерить кадр renderer-а», «Шум CI решает замер», «Список известных нарушений»); «Решения по test-ам», Seam 2;
истории 3, 10, 11; «Волны», Wave 2

Кто: агент.

Глубина ревью: medium (только test-ы).

## Что происходит

- Каждый `delta` стриминга заменяет весь объект `logs` store-а Session (`src/renderer/session/store.ts:127`) и будит
  всех подписчиков. `useSubagentTrees` и `buildSubagentNodes` пересчитывают деревья и Node-ы всех Session на каждый
  кусок (`src/renderer/claude-home/subagents.ts:288`, `src/renderer/canvas/sources/subagents.ts:351`).
- Ни один test не меряет кадры renderer-а. Рывки Canvas при стриминге видит только пользователь.

## Что строить

1. **E2e test** на собранном приложении (Playwright `_electron`): Project из heavy-user fixture Ticket-а 01 открыт на
   Canvas, на нём Session-ы с деревьями Subagent-ов. Одна Session стримит ответ через fake agent.
2. **Мера кадра** — промежуток между двумя callback-ами `requestAnimationFrame` в окне, пока идёт стриминг (spec,
   «Как мерить кадр renderer-а»). Test печатает p95, p99 и максимум кадра.
3. **Budget** (Q2): кадр ≤ 16 ms при стриминге.
4. **Замер шума CI:** пустой Canvas без стриминга на runner-е macOS CI, 5 прогонов. Если он не держит 16 ms, CI
   проверяет только кадры > 200 ms, а 16 ms проверяет локальная команда. Решение и числа — в «Итог». Это расширение
   правила Q2 на кадры (spec, «Решено Orchestrator-ом»); владелец подтверждает его при приёмке черновика.
5. **Ratchet известного нарушения** — тот же, что у Ticket-а 01 (spec, «Ratchet известных нарушений»). Сегодня test
   нарушает budget, поэтому файл `test/perf/known/06-frames-streaming.ts` (владелец — Ticket 06) хранит измеренные
   максимум и p99 кадра. Test красный, только если кадр вырос выше сохранённого больше чем на запас шума.
6. **Локальная команда** для полного budget-а кадра — script в `package.json`.
7. Spec входит в таблицу e2e по путям: он идёт, когда PR меняет store Session, деревья Subagent-ов или их Node-ы.

## Где в коде

- `test/e2e/frame-budget.spec.ts` — e2e (новый).
- `test/e2e/frame-budget.ts` — разбор кадров и решение по budget-у, без Playwright (новый).
- `test/unit/frame-budget.test.ts` — unit test этого разбора (новый).
- `test/perf/known/frames/06-frames-streaming.ts` — известное нарушение (новый). В подпапке frames, а не прямо в
  `test/perf/known/`: budget test main thread читает каждый `.ts` этой папки как свой сценарий (Orchestrator 2026-12-01).
- `scripts/ci-scope.mjs` — `APP_FILES`: файлы fixture-а Ticket-а 01, которые импортирует e2e
  (`test/contract/perf/budget.ts`, `test/contract/perf/heavy-user.ts`, `test/contract/scratch-gen.ts`).
- `scripts/e2e-specs.table.json` — пути, по которым идёт spec.
- `package.json` — локальная команда кадров.
- Read only: `test/contract/perf/heavy-user.ts`, `test/contract/perf/budget.ts`, `test/e2e/session-history-tail.spec.ts`,
  `test/e2e/app-stall.ts`, `src/renderer/session/store.ts`, `src/renderer/canvas/sources/subagents.ts`.

## Test-ы

- E2e кадров на heavy-user fixture со стримингом.
- Пустой Canvas без стриминга — тот же e2e, сценарий замера шума.

## Готово, когда

- [ ] E2e на собранном приложении открывает Project heavy-user fixture, стримит ответ Session и печатает p95, p99 и
      максимум кадра.
- [ ] Budget кадра ≤ 16 ms проверяется; без файла в `test/perf/known/` кадр > 16 ms (или > 200 ms, если так решил
      замер шума) делает test красным.
- [ ] Замер шума на runner-е macOS сделан (5 прогонов пустого Canvas); решение и числа — в «Итог».
- [ ] Числа кадров на сегодняшнем коде — в «Итог»: baseline для Ticket-а 06.
- [ ] Файл `test/perf/known/06-frames-streaming.ts` хранит измеренные максимум и p99 кадра; test красный, только если
      кадр вырос выше них больше чем на запас шума.
- [ ] Spec стоит в таблице e2e по путям store Session и деревьев Subagent-ов.
- [ ] Локальная команда из `package.json` проверяет кадр ≤ 16 ms и завершается сама.
- [ ] `pnpm lint`, `pnpm typecheck`, `pnpm test` — exit 0; `ci-ok` зелёный на head PR.
