# 236 — Красный `main`: части sequence и work-track бюджета кадров дают одиночный кадр 200–385 ms

Type: bug
Status: claimed 2026-12-12T09:14Z
Branch: worfy-polish/236
Blocked by: None — can start immediately
Source: Orchestrator 2026-12-12. Push run 48319713195 на 04c0fe723 (#2855, worfy-agent-turn 11) и push run
48352860936 на f26905405 (#2864), job `macos-e2e (3/3)`: test упал и в попытке, и в retry. Между ними push run на
819c02e65 зелёный.

Кто: агент. Глубина review — `medium`.

## Что происходит

`test/e2e/frame-budget.spec.ts:418` — «renderer frames while a Session streams on the heavy-user fixture: p95, p99 and
the longest frame» — падает на `expect(verdict.failures).toEqual([])` (`:790`) с
`frames-streaming: a frame of N ms, over the budget of 200 ms`. Части `ticket` и `library` — report-only (polish 214,
230); в общий итог идут остальные, и превышают бюджет только две части, которые добавил worfy-agent-turn 11 (#2855
менял только test-ы — код приложения тот же):

| Run | Попытка | sequence max, ms | work-track max, ms | итог max |
|---|---|---|---|---|
| 48352860936 (f26905405) | 1 | 265.9 | 216.6 | 265.9 |
| 48352860936 (f26905405) | retry | 381.4 | 115.7 | 381.4 |
| 48319713195 (04c0fe723) | 1 | 200.8 | 147.8 | 200.8 |

Строки `[frames] slow frame` из лога (f26905405):

- sequence 265.9 ms: «a long animation frame of 259 ms (blocking 192 ms, render 4 ms, style and layout 0 ms), no
  script; main: no block over 200 ms; cpu … renderer 210 %»;
- sequence 381.4 ms (retry): «events: claudeHome.subagentsPushed (sent) ×1; … long animation frame of 385 ms (blocking
  323 ms, render 10 ms) no script»;
- work-track 216.6 ms: «long animation frame of 231 ms (blocking 167 ms, render 210 ms, style and layout 7 ms), scripts
  FrameRequestCallback 6 ms».
- В retry trace части sequence — 142.2 MB, test его не читает (предел 64 MB); `renderer.cpuprofile` retry-я лежит в
  artifact-ах run-а.

«no script» при blocking 192–323 ms и renderer CPU 210 % — похоже на работу вне скриптов кадра: GC, decode, worker,
обработка большого IPC-сообщения (`claudeHome.subagentsPushed`). Это гипотеза, не вывод.

Бюджет 200 ms — решение владельца (worfy-perf, 2026-12-01). Его не поднимают, timeout-ы тоже; части не делают
report-only без решения владельца.

## Что строить

1. Найти, что даёт длинный кадр в Sequence большой Session при прокрутке (1500 px каждые 50 ms) и в живом Work track:
   artifact-ы run-а 48352860936 (`renderer.cpuprofile`, trace work-track), код Sequence (`src/renderer/…sequence…`),
   Work track (`src/renderer/…work-track…`), приём `claudeHome.subagentsPushed` в renderer-е. Что нашли — в «Итог».
2. Убрать причину в коде приложения, чтобы кадр этих частей укладывался в 200 ms на CI Mac. Не менять сценарий части
   так, чтобы он мерил меньше работы (скорость прокрутки, размер fixture, число Subagent-ов остаются).
3. Если причина — размер одного IPC-сообщения или синхронная обработка большого списка, разбить работу по кадрам, как
   `worfy-perf` 06 сделал для `session-delta`.

## Где в коде

- `test/e2e/frame-budget.spec.ts` (`:115-116` описание частей f, g; `:686-720` части; `:770-790` вердикт),
  `test/e2e/frame-budget.ts`
- renderer Sequence и Work track — по grep `sequence-scroll`, `sequence-view`, `work-track-lane`
- приём `claudeHome.subagentsPushed` в renderer-е — по grep
- `test/unit/frame-budget.test.ts`, unit/contract test-ы изменённых модулей

## Готово, когда

- [ ] Причина длинного кадра названа в «Итог» с доказательством (профиль, trace или замер до/после).
- [ ] Unit или contract test на изменённую логику (разбиение работы, кеш, виртуализация — что окажется причиной).
      Красный до правки.
- [ ] `ci-ok` PR-а зелёный, и в нём `macos-e2e` прогнал `frame-budget.spec.ts` с частями sequence и work-track в
      бюджете (scripts/ci-scope.mjs должен выбрать этот spec по изменённым путям); строки
      `[frames] frames-streaming sequence` и `work-track` из лога PR-а — в «Итог» (их вписывает Orchestrator).
