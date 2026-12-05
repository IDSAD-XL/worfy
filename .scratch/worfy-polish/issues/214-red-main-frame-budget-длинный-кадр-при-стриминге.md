# 214 — Красный `main`: e2e бюджета кадров при стриминге Session ловит одиночный кадр 200–700 ms

Type: bug
Status: blocked 2026-12-05T16:48Z
Blocked reason: items 1-2 wait a red macOS run with the [frames] slow frame lines of #2680, to name the cause
Waits: agent
PR: #2680
Branch: worfy-polish/214
Blocked by: —
Source: Orchestrator 2026-12-05, красный `main` дважды. Push run 47511646109 на 1b2b736dc и push run 47531026889 на
469635698, job `macos-e2e (1/3)`: test упал и в попытке, и в retry. Между ними push run 47527123176 на 2741d95b6
зелёный.

Кто: агент. Глубина review — `medium`.

## Что происходит

`test/e2e/frame-budget.spec.ts:185` — «renderer frames while a Session streams on the heavy-user fixture: p95, p99 and
the longest frame» — падает на `expect(verdict.failures).toEqual([])` с
`frames-streaming: a frame of N ms, over the budget of 200 ms`. Строки `[frames] summary` из логов CI:

| Run | Попытка | machine speed | streaming p95 / p99 / max, ms | Итог |
|---|---|---|---|---|
| 47511646109 (1b2b736dc) | 1 | 64.9 | 34.4 / 115.7 / 401.4 | red |
| 47511646109 (1b2b736dc) | retry | 36.1 | 35.6 / 134.9 / 384.3 | red |
| 47531026889 (469635698) | 1 | 44.6 | 33.7 / 83.3 / 684.8 | red |
| 47531026889 (469635698) | retry | 46.9 | 33.6 / 68.9 / 201.5 | red |
| 47505983447 (661383d6c) | 1 | — | 33.4 / 72.5 / 251.4 | red, прошёл retry |
| 47505983447 (661383d6c) | retry | — | 33.7 / 83.3 / 167.1 | green |
| 47527123176 (2741d95b6) | 1 | — | 33.9 / 38.2 / 98.1 | green |

p95 стоит на ~34 ms, а одиночный кадр уходит за 200 ms. Это не общее замедление, а редкая длинная задача в renderer-е
(или в main, которая держит renderer). Commit-ы обоих красных run-ов renderer не трогали (1b2b736dc меняет только
contract test, 469635698 — панель Needs you). Сценарий расширил `worfy-agent-activity` 09 (#2648, 789eecec5: строки
статуса, открытая строка Subagent-а, Ticket card-ы); после него было несколько зелёных run-ов.

Бюджет 200 ms — решение владельца (worfy-perf, 2026-12-01). Его не поднимают, timeout-ы тоже.

## Что строить

1. Найти, что даёт одиночный длинный кадр. По логам и artifact-ам CI (trace, `[frames]` строки), по коду renderer-а на
   пути стриминга (`session-delta` по кадрам из `worfy-perf` 06, строки статуса и Subagent из `worfy-agent-activity`,
   Ticket card-ы), по тому, что происходит в момент длинного кадра. Если причину не видно из того, что test уже пишет,
   сначала добавить в test запись: время и длительность каждого кадра больше 100 ms и какие события стрима пришли в этом
   кадре, чтобы следующий CI run назвал причину.
2. Исправить причину в коде так, чтобы длинной задачи не было (разбить работу по кадрам, убрать синхронную работу из
   обработчика события и т. п.).
3. Если в этом PR причину найти нельзя: PR с записью из пункта 1, ticket остаётся открытым с тем, что известно.
   Запись в `test/perf/known/frames/` (механизм «known» из `worfy-perf`) — только если правила `worfy-perf` разрешают её
   для такого случая и она называет этот ticket; это решение reviewer проверяет отдельно.

## Где в коде

- `test/e2e/frame-budget.spec.ts`, `test/e2e/frame-budget.ts` — сценарий и судья кадров
- `src/renderer/` на пути стриминга: store `session-delta` (worfy-perf 06), строки статуса и Subagent-ов
  (worfy-agent-activity 02, 05, 09), Ticket card-ы со строкой агента
- `docs/adr/` о бюджете кадров (worfy-perf)

## Готово, когда

- [ ] Причина длинного кадра названа в «Итог» с доказательством (лог CI, trace или test, который её воспроизводит).
  - evidence: review pass · PR #2680 · - - · 862aef219cb313976e15d40c884175489d71a564
- [ ] Исправление в коде; unit или component test на исправленное место, красный до правки.
  - evidence: review pass · PR #2680 · - - · 862aef219cb313976e15d40c884175489d71a564
- [ ] Бюджет 200 ms и timeout-ы test-а не изменены.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/frame-budget.test.ts` exit 0 (33 tests; judgeFrames still red past 200 ms, the diff leaves FRAME_BUDGET and test.setTimeout alone) · mac - · 2e01b6524
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/frame-budget.test.ts` exit 0 (36 tests; judgeFrames still red past 200 ms, the diff leaves FRAME_BUDGET and test.setTimeout alone) · mac - · 58237c7af
  - evidence: review pass · PR #2680 · - - · 862aef219cb313976e15d40c884175489d71a564
- [ ] `pnpm lint`, `pnpm typecheck`, `pnpm test` — exit 0; `ci-ok` зелёный на head PR.
  - evidence: ci-check pass · https://github.com/IDSAD-XL/worfy/actions/runs/47537989955/job/145732627560 · ci - · 862aef219cb313976e15d40c884175489d71a564

## Итог

Первый PR (ветка `worfy-polish/214`) — запись из пункта 1. Причина длинного кадра пока не названа, исправления в коде
нет, ticket остаётся открытым.

**Что видно в логах CI.** Строки `[frames]` по частям streaming run-а (job-ы 145648118901 и 145708091591 — красные,
145696109830 — зелёный):

| Run, попытка | canvas max | session-view max | ticket max | p99 всего run-а |
|---|---|---|---|---|
| 47511646109, 1 | 149.3 | 136.3 | 401.4 | 115.7 |
| 47511646109, retry | 384.3 | 211.2 | 196.2 | 134.9 |
| 47531026889, 1 | 83.3 | 133.1 | 684.8 | 83.3 |
| 47531026889, retry | 201.5 | 50.3 | 185.3 | 68.9 |
| 47527123176 (зелёный) | 40.9 | 50.1 | 98.1 | 38.2 |

Длинный кадр бывает во всех трёх частях, то есть он не привязан к одному виду (Canvas, Session view, Ticket card).
В красных run-ах кадров длиннее 100 ms около 1 %, а в двух run-ах больше (p99 115.7 и 134.9 ms). В зелёном таких кадров
нет. Одна ли это работа во всех длинных кадрах, лог не говорит: test печатал только p95, p99 и максимум каждой части.

**Что проверено по коду.** Самая большая работа renderer-а на этой fixture — ответ `claudeHome.subagentsPushed` о
тяжёлой Session: main присылает его примерно раз в секунду, пока writer fixture пишет в файлы её Subagent-ов
(`src/main/push/scheduler.ts`, сбор 950 ms). В ответе 1700 файлов Subagent-ов и 6795 сигналов, около 2.4 MB JSON.
Разовый замер в Node на Mac (диагностика вне PR): копия ответа (`structuredClone`, как IPC) около 5 ms,
`sameData` около 2 ms, `buildSubagentTree` 2.5–5 ms, чтение в main около 24 ms. Даже с CI в 3–5 раз медленнее этого
мало для кадра 200–700 ms. Поэтому по коду причина не доказана. Остаются гипотезы: полная сборка мусора в renderer-е
(каждую секунду в store остаются новые 2.4 MB), совпадение такого ответа с перерисовкой React Flow, или кадр, который
ждал другой процесс (main или GPU), а не занятый поток renderer-а.

**Что добавляет PR.** Каждый кадр streaming run-а от 100 ms (`SLOW_FRAME_MS`) печатается строкой
`[frames] slow frame of … ms in part … at <время>` вместе с тем, что пришло в этом кадре:
- события окна: `agent.event` — в окне, по типу события; все остальные channel-ы — в main, по имени, в момент
  отправки (`<channel> (sent)`). В окне на них нет listener-а: bridge копирует payload каждому listener-у в потоке
  renderer-а, а ответ о Subagent-ах — около 2.4 MB в секунду (review раунда 1);
- long animation frame-ы renderer-а (`PerformanceObserver`, тип `long-animation-frame`): длина, blocking, render,
  style и layout, три самых долгих script-а с тем, кто их вызвал, и местом в bundle;
- блоки main thread больше 200 ms из лога watchdog-а (`<data folder>/diagnostics/main-thread.log`, worfy-perf 03).

Кадр без long animation frame значит, что поток renderer-а был свободен и кадр ждал другой процесс. Следующий красный
CI run этой строкой назовёт виновника. Код строк — `test/e2e/frame-budget.ts` (`slowFrameLines`, `watchInWindow`,
`seenInWindow`, `watchSentInMain`, `sentInMain`), unit test-ы — `test/unit/frame-budget.test.ts`, красные до правки.

Бюджет 200 ms, судья кадров и timeout-ы не менялись. Записи в `test/perf/known/frames/` нет.

**Что ещё неизвестно.** Сама причина. Нужен один CI run с этими строками на красном кадре. После него — исправление
(пункт 2) и, если строки укажут на renderer, unit test на исправленное место.
