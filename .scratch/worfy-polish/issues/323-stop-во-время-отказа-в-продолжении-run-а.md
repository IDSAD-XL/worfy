# 323 — Stop, нажатый, пока worfy отказывается продолжить Run, заканчивает его

Type: task
Status: claimed 2026-12-23T04:40Z
Branch: worfy-polish/317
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
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/autopilot-faults-restart-asked.test.ts --repeats 9` exit 0 (12 of its 13 new tests were red before the fix) · mac - · 81716329777f1a373eb048c9d96c463ce5e128ff
- [ ] То же для Force stop; отказ без клика — как сейчас, Resume и Discard на месте.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/autopilot-faults-restart-asked.test.ts --repeats 9` exit 0 · mac - · 81716329777f1a373eb048c9d96c463ce5e128ff
- [ ] «Итог» тикета 315 и `docs/features/autopilot-faults.md` больше не называют это пробелом.
  - evidence: commit pass · worfy-polish/323: a Stop while a continuation is refused ends the Run · - - · 81716329777f1a373eb048c9d96c463ce5e128ff
- [ ] Mutant-ы красные.
  - evidence: test-run pass · 9 mutants, each: `node scripts/vitest-electron.mjs test/contract/autopilot-faults-restart-asked.test.ts -t "ticket 323"` exit 1 · mac - · 81716329777f1a373eb048c9d96c463ce5e128ff
- [ ] CI PR-а зелёный.

## Где в коде

- `src/main/autopilot/run.ts` — `cutOffAgain`, `refuse`, `endAsked`, `endStopped`

## Итог

- Дефект повторён до правки: из 13 новых contract test-ов 12 красные, тринадцатый — отказ без клика — зелёный.
- Клик на Stop или Force stop, пока worfy отказывает Run-у в продолжении, сразу пишет `run-stopped` со своей причиной
  (`user-stop`, `user-force-stop`). Run закончен: ни Resume, ни Discard, и следующий старт worfy его не продолжает.
- Клик до отказа, пока идут проверки после ожидания Orchestrator-а, кончает Run так же, с `start-cancelled`: он ещё ждал.
  Cancel в строке ожидания — тот же путь, что Stop.
- `run-stopped` на Run один, от первого клика. `continue-refused` стоит перед ним, только если уже писалась до клика.
- **Crash после клика:** строка пишется по клику, до возврата Orchestrator-а, поэтому следующий старт Run не продолжает.
- Отказ без клика — как раньше: `continue-refused`, причина в состоянии, Resume и Discard работают.
- Проверка: 9 mutant-ов красные.
- Остаётся, как после 315: crash между кликом и отказом, пока идут проверки, клик теряет — до нескольких секунд.
