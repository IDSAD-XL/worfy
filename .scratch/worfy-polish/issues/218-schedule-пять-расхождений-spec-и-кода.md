# 218 — Schedule: пять мест, где код расходится со spec-ом worfy-schedules

Type: bug
Status: open
Blocked by: —
Source: worfy-schedules 12 (PR #2724, страницы `docs/features/schedules.md`), «Итог» implementer-а и review PR #2724
(линза docs accuracy, 2026-12-06): все пять расхождений подтверждены по коду с file:line.

Кто: агент. Глубина review — `medium`.

## Что происходит

Spec `.scratch/worfy-schedules/spec.md` обещает, а код на main (после #2724) не делает:

1. **Модель не сверяется с Vendor-ом перед run-ом.** `src/main/schedules/app.ts:44` (`model()`) отдаёт
   `schedule.model` без проверки. Spec: строка 246–247 (псевдоним разрешается заново, другой id — Needs Accept) и строка
   412 таблицы сбоев («Модели нет у Vendor-а» → Skipped: model not available). Ни Skipped, ни Needs Accept по модели не
   наступают.
2. **Ни одна встроенная Duty Assistant-а не берёт источник `schedule`.** `src/shared/assistant/duties.ts:142,150,157`.
   Spec, строка 310: Attention item-ы источника `schedule` (needs-you, missed, needs-accept, paused-after-failures, …).
   Сами item-ы пишутся, но в Waits и в Duty-ях их не видно.
3. **Нет кнопки Remove worktree.** `src/renderer/schedules/ScheduleEditor.tsx:292`: `SchedulesWithEditor` не передаёт
   `onRemoveWorktree`. Spec, строки 292, 336, 556: строка истории «worktree kept» даёт Remove worktree с подтверждением.
4. **Ссылка на PR в истории не заполняется.** `src/main/schedules/run.ts:517` и `src/main/schedules/scheduler.ts:544`
   пишут только `pr: null`. Spec, строка 336: строка истории показывает PR, если он есть.
5. **Пометка offline хранится, но не показывается.** История run-а держит `offline`, `ScheduleHistory` её не выводит.

## Что строить

Для каждого из пяти пунктов: сделать, как говорит spec, test-ом сначала (красный до правки). Если для пункта в «Итог»
какого-то Ticket-а worfy-schedules есть записанное решение отложить его — не строить, а назвать это решение в «Итог»
и поправить строку spec-а одной фразой. После правок — страницы `docs/features/schedules.md` и
`docs/features/ru/schedules.md` описывают новое поведение (раздел о расхождениях со spec-ом убрать или сократить).

## Где в коде

- `src/main/schedules/app.ts` — модель перед run-ом
- `src/main/schedules/run.ts` — исходы run-а, `noticeOf`, поле `pr`
- `src/main/schedules/scheduler.ts` — запись строки истории
- `src/shared/assistant/duties.ts` — источник `schedule` во встроенных Duty
- `src/renderer/schedules/ScheduleEditor.tsx` — `onRemoveWorktree`
- `src/renderer/schedules/ScheduleHistory.tsx` — PR, offline, Remove worktree
- `docs/features/schedules.md`, `docs/features/ru/schedules.md` — описание
- `.scratch/worfy-schedules/spec.md` — только если пункт отложен решением (одна фраза)
- `test/unit/`, `test/contract/` — test-ы модулей выше (по одному на пункт)

## Готово, когда

- [ ] Пункты 1–5: каждый сделан по spec-у с test-ом, красным до правки, или назван отложенным с решением и строкой spec-а.
- [ ] Страницы en и ru описывают новое поведение и говорят одно и то же.
- [ ] `pnpm lint`, `pnpm typecheck`, `pnpm test` — exit 0; `ci-ok` зелёный на head PR.

## Итог
