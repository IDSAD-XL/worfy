# 333 — Run, продолженный до первой Wave, берёт Ticket-ы, которые оставил ему прошлый Force stop

Type: task
Status: claimed 2026-12-23T06:17Z
Branch: worfy-polish/325
Blocked by: 317, 323
Source: замечание implementer-а тикетов 317 и 323, 2026-12-23; найдено чтением кода, не воспроизведено

Кто: агент. Глубина review — `low`.

## Что происходит

Force stop прерывает Wave с 01 и 02. Человек начинает новый Run, и он должен взять их в первую Wave (`resumable`). worfy
перезапускается раньше этой Wave (ожидание Limits, Start window, Orchestrator занят). Run продолжается (`continueRun`,
`src/main/autopilot/run.ts`), но, судя по коду, 01 и 02 уже не берёт: journal отдаёт их только Run-у после него. Они остаются `claimed`
без исполнителя.

## Что делаем

- Сначала test на этот случай. Не воспроизвёлся — сказать в «Итоге» почему и закрыть без правки кода.
- Воспроизвёлся — продолженный Run берёт то, что было дано оборванному (`checkpoint.resumable` предыдущего Run-а), по тому же правилу
  и с теми же исключениями: помеченные «Unknown side effects», Run по названным Ticket-ам, другой Epic.

## Готово, когда

- [ ] Test: Force stop, новый Run, перезапуск до первой Wave, продолжение — Wave берёт 01 и 02; то же, если Run ещё раз остановлен до Wave.
- [ ] Test: помеченный Ticket и Ticket другого Epic-а не берутся.
- [ ] `docs/features/autopilot-faults.md` обновлена, английская и русская. Mutant-ы красные.
- [ ] CI PR-а зелёный.

## Где в коде

- `src/main/autopilot/run.ts` — `continueRun`
- `src/shared/autopilot/checkpoint.ts`
