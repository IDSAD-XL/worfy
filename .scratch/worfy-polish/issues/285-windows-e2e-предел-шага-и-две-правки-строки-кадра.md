# 285 — windows-e2e: предел времени у шага, и две правки строки о длинном кадре

Type: task
Status: open
Blocked by: —
Source: review PR #3244 (worfy-polish/265), 2026-12-22

Кто: агент. Глубина review — `low`. Начинать после merge PR #3244.

## Что происходит

- PR #3244 дал шагу `macos-e2e` свой предел (42 минуты) ниже предела job-а (45): зависший run падает в шаге и успевает
  сохранить `test-results/`. У `windows-e2e` в `.github/workflows/ci.yml` предел только у job-а: зависший run
  отменяется, и журнал test-ов пропадает.
- Нет test-а на состав `busyMs` в `test/e2e/frame-budget.ts`: без `times.sys` test-ы зелёные, а ядра, занятые работой
  kernel, печатались бы свободными.
- Строка о длинном кадре при свободной машине называет две причины (память, lock). Runner — виртуальная машина: её host
  мог забрать ядро, и процент внутри этого не покажет.

## Готово, когда

- [ ] У шага e2e в `windows-e2e` есть предел ниже предела job-а и выше самого долгого зелёного шага; число и run-ы, из
      которых оно взято, — в «Итоге»; `ci-workflow.test.ts` его держит.
- [ ] Test сверяет `busyMs` и `totalMs` с подменённым `os.cpus()`; mutant без `times.sys` красный.
- [ ] Строка называет третью причину.
- [ ] CI PR-а зелёный.

## Где в коде

- `.github/workflows/ci.yml`, `test/contract/ci-workflow.test.ts`
- `test/e2e/frame-budget.ts`, `test/unit/frame-budget.test.ts`
