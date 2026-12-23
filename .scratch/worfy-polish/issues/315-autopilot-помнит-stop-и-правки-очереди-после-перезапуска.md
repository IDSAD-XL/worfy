# 315 — Autopilot после перезапуска worfy помнит Stop и правки очереди

Type: task
Status: done 2026-12-23T03:31Z
PR: #3310
Branch: worfy-polish/315
Blocked by: —
Source: чтение Schedules и Autopilot на main `f936f05b8` агентом Orchestrator-а, 2026-12-23; test на fake agent, который это показывает, красный

Кто: агент. Глубина review — `high`.

## Что происходит

worfy продолжает run Autopilot-а после quit, Update или crash (ADR-0108) по его journal. Три вещи при этом теряются:

1. **Stop забыт.** Человек нажал Stop autopilot во время Wave: в journal `run-stopping`, run ждёт конца хода. worfy закрылся
   раньше и снова запущен в пределах часа. `checkpoint` (`src/shared/autopilot/checkpoint.ts`) `run-stopping` не читает:
   пишется `run-suspended` → `run-continued`, и начинается новая Wave. Run, который остановили, работает дальше без человека.
2. **Правка очереди забыта.** «Remove from queue» и «Add to queue…» во время Wave ждут её конца в памяти (`run.edits`,
   `src/main/autopilot/run.ts`). После перезапуска удалённый Epic снова в очереди и будет запущен, добавленного нет.
   `docs/features/autopilot.md` называет такую потерю только при остановке run-а.
3. **Keep-awake.** Run ждёт сброса Limits через много часов. До перезапуска Mac в таком дальнем ожидании может спать
   (ADR-0097), после него — нет. По чтению: выключение Auto-continue такой run тоже не останавливает.

## Что делаем

1. Run с `run-stopping` без `run-stopped` после старта worfy не продолжается: пишется `run-stopped` (`user-stop`), и человек
   видит его как остановленный. Force stop, прерванный quit-ом, — так же, со своей причиной.
2. Правка очереди пишется в journal, когда её сделали, и переживает quit и crash. Прежняя версия worfy читает такой
   journal без ошибки.
3. Ожидание Limits восстанавливается тем же путём, каким началось.

## Готово, когда

- [ ] Contract test-ы: Stop, затем quit; Stop, затем crash (нет `run-suspended`); Force stop, затем crash. Новой Wave нет, в journal один `run-stopped` с верной причиной.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/autopilot-faults-restart-asked.test.ts` exit 0 · mac - · 579a9119e8202d2e3e0ac0ff1c67b6e34e9347b2
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/autopilot-faults-restart-asked.test.ts` exit 0 · mac - · 1bacafa3e610c9733ef6ccbc8d6e8e09161f1174
- [ ] Stop, после которого человек снова запустил тот же Epic, новый run не задевает.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/autopilot-faults-restart-asked.test.ts` exit 0 · mac - · 579a9119e8202d2e3e0ac0ff1c67b6e34e9347b2
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/autopilot-faults-restart-asked.test.ts` exit 0 · mac - · 1bacafa3e610c9733ef6ccbc8d6e8e09161f1174
- [ ] Contract test-ы: Remove и Add во время Wave, затем quit и crash; очередь та, которую человек видел. Правка, взятая назад до перезапуска, не возвращается.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/autopilot-faults-restart-asked.test.ts` exit 0 · mac - · 579a9119e8202d2e3e0ac0ff1c67b6e34e9347b2
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/autopilot-faults-restart-asked.test.ts` exit 0 · mac - · 1bacafa3e610c9733ef6ccbc8d6e8e09161f1174
- [ ] Contract test: дальнее ожидание Limits после перезапуска отпускает keep-awake; Auto-continue выключен — run ведёт себя, как без перезапуска.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/autopilot-faults-restart-asked.test.ts` exit 0 · mac - · 579a9119e8202d2e3e0ac0ff1c67b6e34e9347b2
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/autopilot-faults-restart-asked.test.ts` exit 0 · mac - · 1bacafa3e610c9733ef6ccbc8d6e8e09161f1174
- [ ] Journal прежней версии читается как раньше; `journal` в `docs/features/autopilot.md` и `docs/features/ru/autopilot.md` обновлён.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/autopilot-checkpoint.test.ts test/unit/autopilot-journal.test.ts test/contract/autopilot-journal.test.ts` exit 0 · mac - · 579a9119e8202d2e3e0ac0ff1c67b6e34e9347b2
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/autopilot-checkpoint.test.ts test/unit/autopilot-journal.test.ts test/contract/autopilot-journal.test.ts` exit 0 · mac - · 1bacafa3e610c9733ef6ccbc8d6e8e09161f1174
- [ ] Mutant-ы красные, по одному на каждую из трёх причин и на crash без `run-suspended`.
  - evidence: test-run pass · mutants M1 (crash, no run-suspended), M2 (Stop), M5 and M6 (queue), M7 (Limits): `node scripts/vitest-electron.mjs test/contract/autopilot-faults-restart-asked.test.ts test/unit/autopilot-checkpoint.test.ts` exit 1 each · mac - · 579a9119e8202d2e3e0ac0ff1c67b6e34e9347b2
  - evidence: test-run pass · mutants M1 (crash, no run-suspended), M2 (Stop), M5 (queue), M7 (Limits): `node scripts/vitest-electron.mjs test/contract/autopilot-faults-restart-asked.test.ts test/unit/autopilot-checkpoint.test.ts` exit 1 each · mac - · 1bacafa3e610c9733ef6ccbc8d6e8e09161f1174
- [ ] CI PR-а зелёный.
  - evidence: review pass · PR #3307 · - - · 8a8df820bb95a7fac163ec937e504ddcda6e5f70

## Где в коде

- `src/shared/autopilot/checkpoint.ts`, `src/shared/autopilot/journal.ts`
- `src/main/autopilot/run.ts` — `recordQuit`, `suspendEnd`, `applyEdits`, продолжение после старта, `LimitsWait`
- `src/shared/autopilot/cycle.ts`

## Итог

- Дефекты повторены до правки: новый `test/contract/autopilot-faults-restart-asked.test.ts` дал 25 красных test-ов из 29.
- **Stop.** На выходе из worfy Run, который человек остановил (Stop, Force stop, Cancel), сразу получает `run-stopped` со своей
  причиной вместо `run-suspended`. После crash это делает следующий старт: `checkpoint` читает `run-stopping` как `stopping`, и старт
  дописывает один `run-stopped`. Правило одного часа, пауза и лимит Run-ов на это не влияют. Строку нельзя записать — Run ждёт решения
  человека с текстом ошибки и сам не идёт.
- Stop во время turn-а очереди gate тоже пишет `run-stopping` (с `wave` 0, пока не ушла ни одна Wave): иначе crash отправил бы эту очередь ещё раз.
- Stop между Wave-ами и Cancel ожидания в чате Orchestrator-а ведут себя так же: клик переживает выход и crash, причина — своя
  (`user-stop`, `limits-timeout`, `turn-error`). На Run — одна `run-stopping`.
- `run-stopped`, который пишет старт, несёт `cutAt`: Run history кончает такой Run на последней строке до crash, а не на старте.
- Stop, пока продолженный Run открывает Orchestrator, возвращает Orchestrator человеку и не держит keep-awake.
- **Очередь.** Новая строка journal `queue-edited` несёт все правки, которые ждут конца Wave; действует последняя. Продолженный Run
  делает их сразу после `run-continued`. Добавленный Epic, которого в Project-е больше нет, пропускается, и сообщение Run-а его называет.
- **Limits.** Продолженный Run ждёт через свой `LimitsWait`: дальнее ожидание отпускает keep-awake, выключенный Auto-continue его
  заканчивает, и тогда, когда его выключили при закрытом worfy. `waiting-until` получил поля `far` и `window`; в journal прежней версии
  дальность берётся из времён, а окно — из `limits-hit`.
- Прежняя версия worfy читает новый journal, но пропускает две строки: `queue-edited` и `run-stopping` с `wave` 0.
- `orchestrator.ts` и `continuity.ts` не менялись: Session остановленного Run-а не получает ни команды Wave, ни повтора текста.
- Проверка: 37 mutant-ов красные. Пять сначала выжили, для каждого добавлен test.
- ADR-0051, ADR-0100 и ADR-0108 получили Amendment от 2026-12-23.
- Остаётся: клик на Stop теряется, если crash пришёл раньше его строки в journal — до нескольких секунд, пока отправляется Wave, выходит
  старый процесс Orchestrator-а или идёт прежний шаг Run-а. При обычном выходе такой клик учтён.
- Остаётся: Stop, нажатый, пока worfy после перезапуска отказывает Run-у в продолжении, Run не заканчивает: человек видит его
  оборванным, с причиной отказа и кнопками Resume и Discard; до следующего старта worfy сам он не пойдёт, а Discard его заканчивает.
