# Code story — worfy-polish 323: Stop, нажатый, пока worfy отказывается продолжить Run, заканчивает его

Kind: pr · Epic: worfy-polish · Ticket: 323 · PR: - · Language: ru

## 1. Что было не так

После перезапуска worfy продолжает Run, но иногда получает отказ: например, Orchestrator не открылся. Stop, нажатый в этот
момент, нигде не записывался. Run оставался оборванным, и следующий старт в пределах часа мог продолжить его сам.

- Требование: [Что происходит](../issues/323-stop-во-время-отказа-в-продолжении-run-а.md#что-происходит)

## 2. Клик пишет конец сразу

Code: `src/main/autopilot/run.ts:2559-2561` · key lines: 2560, 2561

```ts
  private endRefused(run: Run): void {
    if (run.beforeRefusal === null || run.stopLine !== null || !this.asksToStop(run)) return
    void this.endAsked(run)
```

- Что делает: пока идёт отказ, первый клик на Stop или Force stop сразу пишет `run-stopped`. Без отказа или без клика ничего не делает.
- Почему здесь: `stop` и `forceStop` зовут его до своей очереди шагов: возврат Orchestrator-а может идти секунды, и crash в это время не должен вернуть Run.
- Без него: клик жил бы только в памяти и терялся.
- Требование: [Что делаем](../issues/323-stop-во-время-отказа-в-продолжении-run-а.md#что-делаем)
- Риски и пробелы test-ов: клик до отказа, пока идут проверки, пишется, когда отказ начался; crash раньше этого его теряет.

## 3. Отказ уступает клику

Code: `src/main/autopilot/run.ts:2534-2544` · key lines: 2536, 2541

```ts
    run.beforeRefusal = run.cycle
    // Stopped while the checks that refuse it ran, the click's own step still behind them.
    this.endRefused(run)
    // An event of its Session that still waits in the run's order writes no end.
    run.cycle = step(run.cycle, { type: 'stop', reason: 'start-refused' }).state
    this.leaveWait(run)
    await this.release(run, run.taken)
    if (run.stopLine !== null) return this.refusedStopped(run)
    const cutAt = cut.checkpoint.cutOff ?? { after: 'crash' as const, at: new Date(run.startedAt).toISOString() }
    await this.write(run, { kind: 'continue-refused', after: cutAt.after, cutAt: cutAt.at, message: clipLastText(message) })
    const now = await this.lastRun(projectId)
```

- Что делает: запоминает цикл Run-а, пишет конец по клику, который пришёл ещё во время проверок, и после возврата Orchestrator-а смотрит, не закончил ли Run человек.
- Почему здесь: `backToCutOff` возвращает Run в оборванные и пишет `continue-refused`; Ticket называет отказ в «Где в коде».
- Без него: `run-stopped` был бы в journal, а на экране остались бы Resume и Discard.
- Требование: [Готово, когда](../issues/323-stop-во-время-отказа-в-продолжении-run-а.md#готово-когда)
- Риски и пробелы test-ов: клик, который застал запись `continue-refused`, оставляет в journal обе строки; решает `run-stopped`.

## 4. Причина — та, что у обычного Stop

Code: `src/main/autopilot/run.ts:3026-3029` · key lines: 3026, 3028

```ts
    const cycle = { ...(run.beforeRefusal ?? run.cycle) }
    delete cycle.suspended
    const { state, effects } = step(cycle, { type: 'stop', reason: run.wait !== null ? 'start-cancelled' : run.forceRequested ? 'user-force-stop' : (run.cancelRequested ?? 'user-stop') })
    run.cycle = state
```

- Что делает: считает конец от цикла, каким он был до отказа: `user-stop`, `user-force-stop` с Ticket-ами Wave или `start-cancelled`, если Run ещё ждал Orchestrator.
- Почему здесь: `endAsked` уже выбирает причину для выхода из worfy; Ticket просит ту же.
- Без него: отказ уже остановил цикл с `start-refused`, и эта причина попала бы в journal вместо клика.
- Требование: [Что делаем](../issues/323-stop-во-время-отказа-в-продолжении-run-а.md#что-делаем)
- Риски и пробелы test-ов: Force stop после Stop причину не меняет: действует первый клик.

## 5. Что сознательно не меняли

- Отказ без клика: `continue-refused`, Resume и Discard — как раньше, на это есть test.
- Обычный старт, которому отказали: он и так кончается `start-refused`.

## 6. Как проверено

- `test/contract/autopilot-faults-restart-asked.test.ts`: 13 новых test-ов, 12 из них были красными до правки; с `--repeats 9` зелёные, exit 0.
- 9 mutant-ов красные.
- На настоящем Orchestrator-е не проверено: test-ы идут на fake agent.

## Проверить себя

### 1. Почему `run-stopped` пишется по клику, а не в конце отказа?
Ответ: между ними возвращается Orchestrator, это секунды. После crash в этот момент старт увидел бы оборванный Run и продолжил бы его.
Строки: `src/main/autopilot/run.ts:2559-2561`, `src/main/autopilot/run.ts:2534-2544`

### 2. Зачем помнить цикл до отказа?
Ответ: отказ сам останавливает цикл с `start-refused`. Причину клика и Ticket-ы Wave можно взять только из цикла до него.
Строки: `src/main/autopilot/run.ts:3026-3029`
