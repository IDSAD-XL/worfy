# Code story — mutation-2026-12-13-r3 05: После `run-suspended` journal run-а Autopilot не берёт строк

Kind: pr · Epic: mutation-2026-12-13-r3 · Ticket: 05 · PR: - · Language: ru

## 1. Что было не так

При выходе из приложения каждый идущий run Autopilot пишет в свой journal строку `run-suspended`. Она должна остаться
последней: по ней следующий старт понимает, что Run прерван выходом, и продолжает его сам (`run-continued`). Mutation
testing показал: если из `write` убрать проверку `|| run.sealed`, все test-ы остаются зелёными — test-ы выхода читают
journal сразу после `recordQuit` и не создают ни одного события, которое пишет строку позже.

- Требование: [Что происходит](../issues/05-после-run-suspended-journal-run-а-не-берёт-строк.md#что-происходит)

## 2. Где journal закрывается

Code: `src/main/autopilot/run.ts:2605-2613` · key lines: 2609, 2610, 2613

```ts
  private async suspendEnd(run: Run, cause: SuspendCause): Promise<void> {
    if (run.sealed) return
    this.suspend(run)
    const { wave, tickets } = this.waveInWork(run)
    await this.write(run, { kind: 'run-suspended', cause, wave, tickets, wait: run.suspendedWait })
    run.sealed = true
    this.leaveWait(run)
    // No give-back: the Orchestrator closed with every Session, and a start after the quit continues the run.
    await this.release(run, false)
```

- Что делает: пишет `run-suspended`, ставит `run.sealed = true` и только потом отпускает то, что держит run
  (`release`). Код не менялся.
- Почему здесь: Ticket называет `suspendEnd`, строку `run-suspended` и `sealed` как место выжившего mutant-а.
- Без него: всё, что `release` пишет при уходе run-а, встаёт после `run-suspended`.
- Требование: [Где в коде](../issues/05-после-run-suspended-journal-run-а-не-берёт-строк.md#где-в-коде)
- Риски и пробелы test-ов: сценарий тикета — Session закрывается или её turn кончается после `recordQuit` — строки не
  даёт: `release` снимает observer Session раньше. Строку после `run-suspended` даёт cleanup `readGuardLogs` того же
  `release` (`src/main/autopilot/run.ts:2673`): он дочитывает файл отказов guard-а уже после `sealed`.

## 3. Единственная защита — проверка в `write`

Code: `src/main/autopilot/run.ts:4385-4393` · key lines: 4387

```ts
  private async write(run: Run, fields: JournalEventFields, epic = run.epic): Promise<void> {
    // After run-suspended nothing more: it is the run's last line until a start continues it.
    if (run.journal === null || run.sealed) return
    try {
      await run.journal.append(fields, epic)
    } catch (error) {
      console.error(`[autopilot] ${run.projectId}: could not write ${fields.kind} to the journal`, error)
    }
  }
```

- Что делает: после `sealed` не пишет ничего, в том числе `guard-deny` из последнего чтения файла guard-а.
- Почему здесь: Ticket называет `write` и условие `:4387`.
- Без него: за `run-suspended` встаёт `guard-deny`, и journal больше не кончается строкой выхода.
- Требование: [Готово, когда, п. 1](../issues/05-после-run-suspended-journal-run-а-не-берёт-строк.md#готово-когда)
- Риски и пробелы test-ов: другие пути записи после `sealed` (события, поставленные в очередь run-а до снятия
  observer-а, ответ чтения PR в полёте) test-ом не воспроизводятся: они зависят от порядка событий во времени.

## 4. Test: отказ guard-а в последние мгновения Session

Code: `test/contract/autopilot-faults-restart.test.ts:153-163` · key lines: 157, 159, 160, 163

```ts
    // The quit's steps (quitSteps of src/main/quit-grace.ts); the guard refused once more in the Session's last moments,
    // after the halt read its file, so the run reads that line only as it lets the Session go — after run-suspended.
    h.autopilot.suspendAll()
    await h.autopilot.recordKilled()
    await h.registry.haltAll(100)
    const refusal = { time: new Date().toISOString(), rule: 'uncommitted-work', agent: null, agent_id: null, ticket: null, tool: 'Bash', command: 'git reset --hard', session: null }
    appendFileSync(guardLog!, `${JSON.stringify(refusal)}\n`)
    await h.autopilot.recordQuit('quit')

    // run-suspended stays the run's last line: the journal reads as cut off by the quit, not as anything after it.
    expect(h.journal(1).at(-1)).toMatchObject({ kind: 'run-suspended', cause: 'quit', wave: 1, tickets: ['01', '02'] })
```

- Что делает: проходит шаги выхода в порядке `quit-grace.ts`; между `haltAll` и `recordQuit` дописывает отказ в файл
  guard-а Session Orchestrator-а и требует, чтобы последней строкой journal осталась `run-suspended`. Дальше test
  перезапускает приложение и требует `run-continued` с `after: 'quit'` и новую Волну.
- Почему здесь: Ticket просит test рядом с test-ом выхода в середине Волны этого файла. Папка guard-а задаётся на
  `h.registry` через `Object.assign` (`:146`): у `faultRun` нет такой опции, а `test/contract/autopilot-faults-setup.ts`
  не в следе тикета.
- Без него: mutant «убрать `|| run.sealed`» выживает, и после перезапуска Run может не продолжиться сам.
- Требование: [Что делаем](../issues/05-после-run-suspended-journal-run-а-не-берёт-строк.md#что-делаем)
- Риски и пробелы test-ов: если чтение файла, начатое концом turn-а при `haltAll`, ещё не кончилось к дописке, отказ
  попадёт в journal до `run-suspended`; test тогда зелёный и с mutant-ом, но без mutant-а не краснеет.

## 5. Как проверено

- Mutant «убрано `|| run.sealed` в `write`»: `node scripts/vitest-electron.mjs test/contract/autopilot-faults-restart.test.ts -t "nothing follows run-suspended"`
  — exit 1, последняя строка `guard-deny`.
- Mutant «`run.sealed = true` после `await this.release(run, false)`»: та же команда — exit 1, то же.
- Без mutant-а: `node scripts/vitest-electron.mjs test/contract/autopilot-faults-restart.test.ts` — exit 0, 19 test-ов;
  `pnpm typecheck` — exit 0; `pnpm lint` — exit 0.

## Проверить себя

1. Почему отказ дописывается после `haltAll`, а не до него?
   Ответ: конец turn-а при `haltAll` сам читает файл guard-а, и отказ попал бы в journal до `run-suspended`; после
   `haltAll` его читает только cleanup `release`, уже после `sealed`.
   Строки: `test/contract/autopilot-faults-restart.test.ts:153-159`
2. Почему сценарий тикета «Session закрывается после `recordQuit`» не убивает mutant?
   Ответ: `release` в `suspendEnd` снимает observer Session, и события после него до `write` не доходят.
   Строки: `src/main/autopilot/run.ts:2613`
