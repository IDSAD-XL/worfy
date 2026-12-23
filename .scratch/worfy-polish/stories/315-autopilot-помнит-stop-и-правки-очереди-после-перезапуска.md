# Code story — worfy-polish 315: Autopilot после перезапуска worfy помнит Stop и правки очереди

Kind: pr · Epic: worfy-polish · Ticket: 315 · PR: - · Language: ru

## 1. Что было не так

worfy продолжает Run Autopilot-а после выхода, Update или crash по его journal. Три вещи при этом терялись. Run, который
человек остановил кнопкой Stop, шёл дальше и начинал новую Wave. Epic, убранный из очереди во время Wave, возвращался, а
добавленный пропадал. Дальнее ожидание Limits держало Mac без сна, и выключенный Auto-continue его не заканчивал.

- Требование: [Что происходит](../issues/315-autopilot-помнит-stop-и-правки-очереди-после-перезапуска.md#что-происходит)

## 2. Выход: остановленный Run заканчивается, а не откладывается

Code: `src/main/autopilot/run.ts:2964-2967` · key lines: 2965

```ts
    // A Run a person stopped ends here, whatever its Stop still waited for: it is not to go on after the start.
    const line = run.stopLine ?? (this.asksToStop(run) ? this.endAsked(run) : this.write(run, { kind: 'run-suspended', cause, wave, tickets, wait: run.suspendedWait }))
    run.sealed = true
    await line
```

- Что делает: на выходе Run, который человек остановил, получает `run-stopped` со своей причиной. Остальные получают `run-suspended`, как раньше. Если `run-stopped` уже пишется, второй строки нет.
- Почему здесь: `suspendEnd` пишет последнюю строку Run-а перед выходом. Причину выбирает `endAsked`, тем же шагом цикла, что и обычный Stop.
- Без него: journal кончался бы на `run-suspended`, и следующий старт продолжил бы Run.
- Требование: [Что делаем](../issues/315-autopilot-помнит-stop-и-правки-очереди-после-перезапуска.md#что-делаем)
- Риски и пробелы test-ов: пока отправляется Wave, выходит старый процесс Orchestrator-а или идёт прежний шаг Run-а, клик на Stop помнит только память. При обычном выходе он учтён, при crash в это время (до нескольких секунд) — нет.

## 3. Checkpoint: Stop действует, пока Run не продолжен

Code: `src/shared/autopilot/checkpoint.ts:218-233` · key lines: 219, 231

```ts
      case 'run-stopping':
        stopping = event.reason
        break
      case 'run-stopped':
        stopped = { reason: event.reason, tickets: [...(event.tickets ?? [])], at: event.at }
        waiting = null
        break
      case 'run-suspended':
        suspended = { after: event.cause, at: event.at }
        break
      case 'run-continued':
        // It went on: by a build that did not know a Stop from before the restart, or because a person resumed it.
        suspended = null
        stopping = null
        stopped = null
        break
```

- Что делает: `run-stopping` запоминается как `stopping` и снимается только строкой `run-continued`.
- Почему здесь: checkpoint — единственное место, где старт узнаёт из journal, чем кончился Run. Он читает и journal прежней версии, где после `run-stopping` стоит `run-suspended`.
- Без него: после crash без `run-suspended` старт не узнал бы, что Run остановили.
- Требование: [Что делаем](../issues/315-autopilot-помнит-stop-и-правки-очереди-после-перезапуска.md#что-делаем)
- Риски и пробелы test-ов: если Run с Stop уже продолжила прежняя версия, Stop считается снятым: Run ушёл дальше.

## 4. Старт: Run получает свой конец

Code: `src/main/autopilot/run.ts:2349-2360` · key lines: 2353, 2355

```ts
  private async endStopped(projectId: string, cut: CutOffRun, reason: string): Promise<void> {
    try {
      const journal = await this.reopen(cut.checkpoint.run)
      // It was over with the app, maybe days ago: the Run history ends it at the last line before this one.
      await journal.append({ kind: 'run-stopped', reason, cutAt: cut.events.at(-1)?.at }, cut.checkpoint.epic)
    } catch (error) {
      this.leaveCutOff(projectId, cut, `Autopilot was stopped before the restart, but its stop could not be written: ${messageOf(error)}`)
      return
    }
    const resumable = (await this.lastRun(projectId))?.checkpoint.resumable ?? []
    this.stoppedState(projectId, cut.checkpoint, { reason: reason as AutopilotStopReason, resumable: resumable.map(Number), marks: marksOf(cut.checkpoint) })
  }
```

- Что делает: дописывает один `run-stopped` и показывает Run остановленным. Новой Wave и текстов в Session Orchestrator-а нет. `cutAt` — время последней строки до обрыва: на нём Run history кончает Run.
- Почему здесь: `readCutOff` зовёт его раньше правила одного часа, паузы и лимита Run-ов: решать здесь человеку нечего.
- Без него: после crash остановленный Run начал бы новую Wave.
- Требование: [Готово, когда](../issues/315-autopilot-помнит-stop-и-правки-очереди-после-перезапуска.md#готово-когда)
- Риски и пробелы test-ов: если строку записать нельзя, Run ждёт решения человека с текстом ошибки и сам не идёт; следующий старт пробует снова. Test на это есть.

## 5. Правка очереди попадает в journal по клику

Code: `src/main/autopilot/run.ts:1846-1858` · key lines: 1849, 1857

```ts
    // Between Waves — waiting for the Orchestrator, the budget or the Start window, or a continued run for the Limits
    // before its first Wave — the change is made now. During a Wave the journal keeps what waits, over a restart too.
    if (run.wait !== null || run.boundary !== null || run.cycle.phase === 'starting') await this.applyEdits(run)
    else await this.journalEdits(run)
    return null
  }

  /** `queue-edited`: every edit that waits now, none once the last is gone. */
  private async journalEdits(run: Run): Promise<void> {
    const { add, remove } = run.edits
    run.editsJournaled = add.length + remove.length > 0
    await this.write(run, { kind: 'queue-edited', add: [...add], remove: [...remove] })
  }
```

- Что делает: между Wave-ами правка делается сразу. Во время Wave пишется `queue-edited` со всеми правками, которые ещё ждут.
- Почему здесь: `edit` — общий путь Add и Remove. Строка несёт весь список, поэтому правка, взятая назад, исчезает из следующей строки, и порядок строк восстанавливать не нужно.
- Без него: правка жила бы только в памяти, и перезапуск её терял бы.
- Требование: [Что делаем](../issues/315-autopilot-помнит-stop-и-правки-очереди-после-перезапуска.md#что-делаем)
- Риски и пробелы test-ов: прежняя версия worfy пропускает незнакомую строку: journal читается, но правку она после своего перезапуска не сделает.

## 6. Продолженный Run сразу делает правки

Code: `src/main/autopilot/run.ts:2649-2650` · key lines: 2650

```ts
        // The cut-off Wave is over: the changes of the queue that waited for its end are made now (worfy-polish ticket 315).
        await this.applyEdits(run)
```

- Что делает: после `run-continued` очередь меняется до выбора следующей Wave.
- Почему здесь: прерванная Wave закончилась вместе с worfy, а правки ждали её конца.
- Без него: убранный Epic остался бы в очереди и запустился, когда до него дошло бы дело, а добавленного не было бы.
- Требование: [Готово, когда](../issues/315-autopilot-помнит-stop-и-правки-очереди-после-перезапуска.md#готово-когда)
- Риски и пробелы test-ов: добавленный Epic, которого в Project-е больше нет, пропускается, и сообщение Run-а его называет. Пустая `queue-edited` (`journalEdits`) не даёт следующему старту сказать это ещё раз.

## 7. Ожидание Limits продолжается тем же путём

Code: `src/main/autopilot/run.ts:2860-2865` · key lines: 2862, 2864

```ts
  private async limitsRestored(run: Run, wait: LimitsWait, until: number, was: NonNullable<RunCheckpoint['waiting']>): Promise<void> {
    // A journal of before the ticket has the window only as the refusal named it.
    wait.restore(was.window ?? run.continuedFrom?.events.findLast((event) => event.kind === 'limits-hit')?.window ?? null, was.far === true)
    this.sleepUntil(run, wait, until)
    await this.farWaitDropped(run)
  }
```

- Что делает: возвращает собственное ожидание Run-а: дальнее отпускает keep-awake, а выключенный Auto-continue его заканчивает — и тогда, когда его выключили при закрытом worfy.
- Почему здесь: `go` начинает продолженный Run. Раньше любое ожидание шло через ожидание перед Wave, которое всегда держит keep-awake.
- Без него: Mac не спал бы часами до сброса Limits.
- Требование: [Готово, когда](../issues/315-autopilot-помнит-stop-и-правки-очереди-после-перезапуска.md#готово-когда)
- Риски и пробелы test-ов: окно и дальность берутся из полей `window` и `far` строки `waiting-until`, а в journal прежней версии — из `limits-hit` и из времён. На настоящем сне Mac-а не проверено, test-ы идут на своих часах.

## 8. Одна `run-stopping` на каждый Stop и Cancel

Code: `src/main/autopilot/run.ts:4120-4124` · key lines: 4121, 4123

```ts
  private async noteStopping(run: Run, reason: AutopilotStopReason, wave?: { wave: number; tickets: number[]; inWork: number[] }): Promise<void> {
    if (run.stoppingNoted) return
    run.stoppingNoted = true
    await this.write(run, { kind: 'run-stopping', reason, wave: wave?.wave ?? run.cycle.wave, tickets: (wave?.tickets ?? []).map(ticketNumber), inWork: (wave?.inWork ?? []).map(ticketNumber) })
  }
```

- Что делает: пишет `run-stopping` с причиной, с которой Run закончится. Без Wave строка идёт без Ticket-ов.
- Почему здесь: её зовут три места: Stop во время Wave, Stop между Wave-ами перед последними чтениями конца и Cancel ожидания. Поле `stoppingNoted` не даёт второй строки.
- Без него: crash во время последних чтений (до нескольких секунд) вернул бы Run, который человек остановил или чьё ожидание отменил.
- Требование: [Готово, когда](../issues/315-autopilot-помнит-stop-и-правки-очереди-после-перезапуска.md#готово-когда)
- Риски и пробелы test-ов: строку с `wave` 0 прежняя версия worfy пропускает.

## 9. Stop, пока продолженный Run открывает Orchestrator

Code: `src/main/autopilot/run.ts:2688-2693` · key lines: 2690, 2691

```ts
    // A Stop or the quit while the Orchestrator opened has ended the run, which had not taken it: a person gets it back.
    // The quit closes it with every Session.
    if (endedMeanwhile(run)) {
      if (!this.quitting) await this.giveBackUntaken(projectId)
      return this.state(projectId)
    }
```

- Что делает: Run уже остановлен — Orchestrator возвращается человеку, keep-awake не берётся.
- Почему здесь: `takeOrWait` ждёт Orchestrator, а кнопка Stop в это время уже видна.
- Без него: Orchestrator остался бы без присмотра и без Run-а, а Mac не спал бы до выхода из worfy.
- Требование: [Готово, когда](../issues/315-autopilot-помнит-stop-и-правки-очереди-после-перезапуска.md#готово-когда)
- Риски и пробелы test-ов: на настоящем Orchestrator-е не проверено, test идёт на fake agent.

## 10. Что сознательно не меняли

- Ticket-ы, которые остановленная Wave оставила в работе, Run после Stop не возобновляет: по ADR-0051 они за человеком.
- `src/main/agent/continuity.ts` и `src/main/agent/orchestrator.ts`: Session остановленного Run-а и так не получает «continue».
- Ожидания бюджета, Start window и повтора turn-а идут прежним путём.

## 11. Как проверено

- `test/contract/autopilot-faults-restart-asked.test.ts`: 52 test-а — выход, Update, shutdown и crash. До правки 25 из первых 29 были красными.
- 37 mutant-ов: на Stop, на crash без `run-suspended`, на правки очереди, на ожидание Limits и на правки после review — все красные.
  Пять сначала выжили, для каждого добавлен test.
- Полный gate локально не запускался: полный run — в CI.

## Проверить себя

### 1. Почему одного `run-stopped` на выходе мало?
Ответ: при crash worfy ничего не успевает записать. В journal остаётся только `run-stopping`, и закончить Run может лишь следующий старт.
Строки: `src/main/autopilot/run.ts:2349-2360`, `src/shared/autopilot/checkpoint.ts:218-220`

### 2. Что останется в очереди, если во время Wave человек добавил Epic, тут же убрал его, и worfy закрылся?
Ответ: очередь прежняя, без этого Epic-а. Вторая `queue-edited` пуста, а при чтении journal действует последняя.
Строки: `src/main/autopilot/run.ts:1846-1858`

### 3. Чем восстановленное ожидание Limits отличается от ожидания бюджета?
Ответ: оно идёт через `LimitsWait` Run-а, поэтому дальнее отпускает keep-awake и слушает Auto-continue. Ожидание бюджета держит keep-awake.
Строки: `src/main/autopilot/run.ts:2860-2865`
