# 333 — Run, продолженный до первой Wave, берёт Ticket-ы, которые оставил ему прошлый Force stop

Type: task
Status: done 2026-12-23T12:52Z
PR: #3325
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
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/autopilot-faults-restart-asked.test.ts test/unit/autopilot-checkpoint.test.ts --repeats 9` exit 0 · mac - · ef2187a02eac061c75d699ce8198e0ba5a198fd5
- [ ] Test: помеченный Ticket и Ticket другого Epic-а не берутся.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/autopilot-faults-restart-asked.test.ts test/unit/autopilot-checkpoint.test.ts --repeats 9` exit 0 · mac - · ef2187a02eac061c75d699ce8198e0ba5a198fd5
- [ ] `docs/features/autopilot-faults.md` обновлена, английская и русская. Mutant-ы красные.
  - evidence: test-run pass · 8 mutants, each: `node scripts/vitest-electron.mjs test/unit/autopilot-checkpoint.test.ts test/contract/autopilot-faults-restart-asked.test.ts` exit 1; `pnpm lint` exit 0 · mac - · ef2187a02eac061c75d699ce8198e0ba5a198fd5
- [ ] CI PR-а зелёный.
  - evidence: review pass · PR #3324 · - - · 77b31097676f45155e7b1579a6c2e445718a1cf5

## Где в коде

- `src/main/autopilot/run.ts` — `continueRun`
- `src/shared/autopilot/checkpoint.ts`

## Итог

- Дефект воспроизвёлся: продолженный Run останавливался с `no-ready-wave`, а 01 и 02 оставались `claimed` без исполнителя.
- **Checkpoint оборванного Run-а говорит, что ему оставил прошлый Run** (`given`), пока он не отправил ни одной Wave. Продолжение
  берёт эти Ticket-ы в первую Wave, как их взял бы старт, — и после второго перезапуска тоже.
- **Дважды Ticket не отдаётся.** После первой Wave `given` пуст: дальше действуют Ticket-ы самой Wave.
- Исключения те же, что у старта: помеченные «Unknown side effects», Ticket-ы другого Epic-а и, в Run-е по названным Ticket-ам, те,
  которых он не называет. Последние остаются следующему Run-у (`carried`); состояние продолженного Run-а раньше их теряло.
- Stop и Discard до первой Wave оставляют эти Ticket-ы следующему Run-у. По journal-ам так было и раньше, но состояние в приложении
  говорило «ничего». Лишнего в `run-stopped` такой Run не пишет.
- Попутно исправлено то же правило для очереди: Run, перешедший к следующему Epic-у и остановленный до его Wave, отдавал ему номера
  Ticket-ов прошлого Epic-а.
- Формат journal-а не менялся.
- Проверка: 8 mutant-ов красные. Девятый выжил и показал лишнюю проверку: помеченный Ticket отсеян раньше, при чтении прошлого
  Run-а. Её убрал.
