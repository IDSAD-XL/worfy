# 285 — windows-e2e: предел времени у шага, и две правки строки о длинном кадре

Type: task
Status: done 2026-12-22T05:45Z
PR: #3248
Branch: worfy-polish/285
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
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/ci-workflow.test.ts` exit 0 · mac - · ae1f57ca07a8ea1b3592755ca1e042a07d13f091
- [ ] Test сверяет `busyMs` и `totalMs` с подменённым `os.cpus()`; mutant без `times.sys` красный.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/frame-budget.test.ts --repeats 9` exit 0 · mac - · ae1f57ca07a8ea1b3592755ca1e042a07d13f091
- [ ] Строка называет третью причину.
  - evidence: commit pass · worfy-polish/285: a stuck windows-e2e run fails in its step, the CPU of the kernel counts as busy under a test · - - · ae1f57ca07a8ea1b3592755ca1e042a07d13f091
- [ ] CI PR-а зелёный.

## Где в коде

- `.github/workflows/ci.yml`, `test/contract/ci-workflow.test.ts`
- `test/e2e/frame-budget.ts`, `test/unit/frame-budget.test.ts`

## Итог

- Шаг e2e в `windows-e2e` получил предел 42 минуты, как у `macos-e2e`: выше `globalTimeout` Playwright (40 минут) и ниже
  предела job-а (45). Зависший run падает в шаге, и `test-results/` сохраняются.
- Число проверено по 104 зелёным job-ам (13 run-ов main, 12-16 … 12-22): шаг шёл 303–554 с, подготовка до него
  57–117 с. Самая долгая подготовка и 42 минуты вместе — меньше 44 минут.

  | Run | Шаг e2e, с | До шага, с |
  |---|---|---|
  | 49693088019 | 373–554 | 62–93 |
  | 50200610039 | 390–547 | 68–93 |
  | 50430518276 | 404–533 | 74–101 |
  | 50450408317 | 344–553 | 65–91 |
  | 50648475716 | 341–553 | 58–83 |
  | 50652458013 | 415–552 | 72–101 |
  | 50661680613 | 367–498 | 64–88 |
  | 50667235323 | 398–517 | 66–93 |
  | 50722814594 | 349–531 | 59–104 |
  | 50750493457 | 350–542 | 57–117 |
  | 50757555497 | 355–552 | 65–89 |
  | 50923259730 | 303–506 | 57–83 |
  | 50950222616 | 438–527 | 68–96 |

- Test сверяет `busyMs` и `totalMs` с подменённым `os.cpus()`: mutant без `times.sys` красный, без `user`, `nice` и `irq` — тоже.
- Третья причина названа там же, где первые две, — в пояснении к строке в `test/e2e/frame-budget.ts` (`cpuIn`): host
  виртуальной машины забрал ядро, и процент внутри этого не показывает. Сама печатная строка причин не называет, только
  проценты; она не менялась.

gate fast не запускался: полный run делает CI.
