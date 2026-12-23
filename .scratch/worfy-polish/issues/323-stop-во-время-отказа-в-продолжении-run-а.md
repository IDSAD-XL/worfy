# 323 — Stop, нажатый, пока worfy отказывается продолжить Run, заканчивает его

Type: task
Status: open
Blocked by: 315
Source: review и отчёт implementer-а тикета 315, 2026-12-23; найдено чтением кода, test-ом не проверено

Кто: агент. Глубина review — `medium`.

## Что происходит

После перезапуска worfy продолжает Run, но продолжение отклонено (`cutOffAgain`, `src/main/autopilot/run.ts`): например,
Orchestrator не открылся. Человек нажал Stop в этот момент. Run остаётся оборванным с Resume и Discard, а Stop нигде не
записан. Если с обрыва прошло меньше часа, следующий старт worfy может продолжить этот Run сам, хотя человек его остановил.

## Что делаем

Клик на Stop, Force stop или Cancel, который застал отказ, заканчивает Run: в журнале одна `run-stopping` или
`run-stopped` с его причиной, как в `endAsked` и `endStopped`; решать человеку больше нечего.

## Готово, когда

- [ ] Contract test: отказ в продолжении, Stop до его конца, ещё один старт worfy — Run закончен, новой Wave нет. Красный до правки.
- [ ] То же для Force stop; отказ без клика — как сейчас, Resume и Discard на месте.
- [ ] «Итог» тикета 315 и `docs/features/autopilot-faults.md` больше не называют это пробелом.
- [ ] Mutant-ы красные.
- [ ] CI PR-а зелёный.

## Где в коде

- `src/main/autopilot/run.ts` — `cutOffAgain`, `refuse`, `endAsked`, `endStopped`
