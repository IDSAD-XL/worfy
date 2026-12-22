# 274 — Schedules: одна запись истории на дату и верная причина пропуска

Type: task
Status: claimed 2026-12-22T05:07Z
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
- [ ] Test: повтор записи сохраняет первую причину.
- [ ] Оба теста порядка краснеют при обратном порядке: отказ `putRun` в догоняющем проходе, отказ отметки в срок.
- [ ] CI PR-а зелёный.

## Где в коде

- `src/main/schedules/scheduler.ts`
- `src/main/schedules/run.ts` — `ScheduledRuns.start`: id строки истории (добавлено в работе, причина в «Итоге»)
- `test/unit/schedule-scheduler.test.ts`
- `docs/features/schedules.md`
