# 274 — Schedules: одна запись истории на дату и верная причина пропуска

Type: task
Status: done 2026-12-22T05:45Z
PR: #3248
Branch: worfy-polish/274
Blocked by: —
Source: review PR #3233 (audit-2026-12-21/22), 2026-12-22. Начинать после merge этого PR-а.

Кто: агент. Глубина review — `low`.

## Что происходит

- `stop()` во время проверок перед запуском пишет для даты «worfy closed», а сам запуск потом пишет свою строку: две
  записи на одну дату (`src/main/schedules/scheduler.ts`).
- Повтор записи о пропуске заменяет причину «worfy closed» на «Mac asleep»: причина берётся заново, а не из уже
  выбранной.
- Два теста порядка вызовов `handled()` (`schedule-scheduler.test.ts`) остаются зелёными, когда порядок меняется.

## Готово, когда

- [ ] Test: `stop()` в середине проверок — в истории одна строка на дату.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/schedule-scheduler.test.ts --repeats 9` exit 0 · mac - · d3504c6406ef814bb8782ca63369d7e4d5f0ee4a
- [ ] Test: повтор записи сохраняет первую причину.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/schedule-scheduler.test.ts --repeats 9` exit 0 · mac - · d3504c6406ef814bb8782ca63369d7e4d5f0ee4a
- [ ] Оба теста порядка краснеют при обратном порядке: отказ `putRun` в догоняющем проходе, отказ отметки в срок.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/schedule-scheduler.test.ts --repeats 9` exit 0 · mac - · d3504c6406ef814bb8782ca63369d7e4d5f0ee4a
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/schedule-scheduler.test.ts` exit 1 with either order reversed, exit 0 without the mutant · mac - · d3504c6406ef814bb8782ca63369d7e4d5f0ee4a
- [ ] CI PR-а зелёный.

## Где в коде

- `src/main/schedules/scheduler.ts`
- `src/main/schedules/run.ts` — `ScheduledRuns.start`: id строки истории (добавлено в работе, причина в «Итоге»)
- `test/unit/schedule-scheduler.test.ts`
- `docs/features/schedules.md`

## Итог

У даты один id строки истории: его выбирает scheduler, когда ставит дату в очередь, и под ним пишут и `stop()` («Missed:
worfy closed»), и сам запуск. Поздняя строка запуска ложится на место «Missed»; наоборот не бывает: `stop()` не пишет для
даты, у которой строка уже есть. Запуск, который не начался, оставляет «Missed». У Run now и у каждой следующей даты id свой.

`src/main/schedules/run.ts` в списке файлов не было. Строку запуска создаёт только он, а удалять строки store не умеет, поэтому
в `ScheduledRuns.start` добавлен необязательный параметр `lineId` (разрешил Orchestrator).

Причина пропуска хранится, пока даты не отмечены: повтор от таймера берёт её, а не «Mac asleep». После restart-а остаётся
причина уже записанной строки.

Test-ы порядка: отказ отметки в срок и отказ `putRun` в догоняющем проходе; при обратном порядке каждый красный. Test-файл —
`test/unit/schedule-scheduler.test.ts`, а не путь под `src/`, как было в Ticket-е.
