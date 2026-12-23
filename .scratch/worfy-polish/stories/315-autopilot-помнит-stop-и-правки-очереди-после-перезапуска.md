# Code story — worfy-polish 315: Autopilot после перезапуска worfy помнит Stop и правки очереди

Kind: pr · Epic: worfy-polish · Ticket: 315 · PR: - · Language: ru

## 1. Что было не так

worfy продолжает Run Autopilot-а после выхода, Update или crash по его journal. Три вещи при этом терялись. Run, который
человек остановил кнопкой Stop, шёл дальше и начинал новую Wave. Epic, убранный из очереди во время Wave, возвращался, а
добавленный пропадал. Дальнее ожидание Limits держало Mac без сна, и выключенный Auto-continue его не заканчивал.

- Требование: [Что происходит](../issues/315-autopilot-помнит-stop-и-правки-очереди-после-перезапуска.md#что-происходит)

## 2. Выход: остановленный Run заканчивается, а не откладывается

Code: `src/main/autopilot/run.ts:2905-2908` · key lines: 2906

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
- Риски и пробелы test-ов: клик на Stop, чей шаг ещё стоит в очереди, помнит только память. При обычном выходе он учтён, при crash в эти миллисекунды — нет.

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

Code: `src/main/autopilot/run.ts:2309-2319` · key lines: 2312, 2314

```ts
  private async endStopped(projectId: string, cut: CutOffRun, reason: string): Promise<void> {
    try {
      const journal = await this.reopen(cut.checkpoint.run)
      await journal.append({ kind: 'run-stopped', reason }, cut.checkpoint.epic)
    } catch (error) {
      this.leaveCutOff(projectId, cut, `Autopilot was stopped before the restart, but its stop could not be written: ${messageOf(error)}`)
      return
    }
    const resumable = (await this.lastRun(projectId))?.checkpoint.resumable ?? []
    this.stoppedState(projectId, cut.checkpoint, { reason: reason as AutopilotStopReason, resumable: resumable.map(Number), marks: marksOf(cut.checkpoint) })
  }
```

- Что делает: дописывает один `run-stopped` и показывает Run остановленным. Новой Wave и текстов в Session Orchestrator-а нет.
- Почему здесь: `readCutOff` зовёт его раньше правила одного часа, паузы и лимита Run-ов: решать здесь человеку нечего.
- Без него: после crash остановленный Run начал бы новую Wave.
- Требование: [Готово, когда](../issues/315-autopilot-помнит-stop-и-правки-очереди-после-перезапуска.md#готово-когда)
- Риски и пробелы test-ов: если строку записать нельзя, Run ждёт решения человека с текстом ошибки и сам не идёт; следующий старт пробует снова. Test на это есть.

## 5. Правка очереди попадает в journal по клику

Code: `src/main/autopilot/run.ts:1831-1834` · key lines: 1834

```ts
    // Between Waves — waiting for the Orchestrator, the budget or the Start window, or a continued run for the Limits
    // before its first Wave — the change is made now. During a Wave the journal keeps what waits, over a restart too.
    if (run.wait !== null || run.boundary !== null || run.cycle.phase === 'starting') await this.applyEdits(run)
    else await this.write(run, { kind: 'queue-edited', add: [...run.edits.add], remove: [...run.edits.remove] })
```

- Что делает: между Wave-ами правка делается сразу. Во время Wave пишется `queue-edited` со всеми правками, которые ещё ждут.
- Почему здесь: `edit` — общий путь Add и Remove. Строка несёт весь список, поэтому правка, взятая назад, исчезает из следующей строки, и порядок строк восстанавливать не нужно.
- Без него: правка жила бы только в памяти, и перезапуск её терял бы.
- Требование: [Что делаем](../issues/315-autopilot-помнит-stop-и-правки-очереди-после-перезапуска.md#что-делаем)
- Риски и пробелы test-ов: прежняя версия worfy пропускает незнакомую строку: journal читается, но правку она после своего перезапуска не сделает.

## 6. Продолженный Run сразу делает правки

Code: `src/main/autopilot/run.ts:2607-2609` · key lines: 2608, 2609

```ts
        // The cut-off Wave is over: the changes of the queue that waited for its end are made now (worfy-polish ticket 315).
        if (run.edits.add.length + run.edits.remove.length > 0) await this.applyEdits(run)
        else if (gone.length > 0) await this.write(run, { kind: 'queue-edited', add: [], remove: [] })
```

- Что делает: после `run-continued` очередь меняется до выбора следующей Wave.
- Почему здесь: прерванная Wave закончилась вместе с worfy, а правки ждали её конца.
- Без него: убранный Epic остался бы в очереди и запустился, когда до него дошло бы дело, а добавленного не было бы.
- Требование: [Готово, когда](../issues/315-autopilot-помнит-stop-и-правки-очереди-после-перезапуска.md#готово-когда)
- Риски и пробелы test-ов: добавленный Epic, которого в Project-е больше нет, пропускается, и сообщение Run-а его называет. Пустая `queue-edited` не даёт следующему старту сказать это ещё раз.

## 7. Ожидание Limits продолжается тем же путём

Code: `src/main/autopilot/run.ts:2804-2808` · key lines: 2805, 2807

```ts
  private async limitsRestored(run: Run, wait: LimitsWait, until: number, far: boolean): Promise<void> {
    wait.restore(run.continuedFrom?.events.findLast((event) => event.kind === 'limits-hit')?.window ?? null, far)
    this.sleepUntil(run, wait, until)
    await this.farWaitDropped(run)
  }
```

- Что делает: возвращает собственное ожидание Run-а: дальнее отпускает keep-awake, а выключенный Auto-continue его заканчивает — и тогда, когда его выключили при закрытом worfy.
- Почему здесь: `go` начинает продолженный Run. Раньше любое ожидание шло через ожидание перед Wave, которое всегда держит keep-awake.
- Без него: Mac не спал бы часами до сброса Limits.
- Требование: [Готово, когда](../issues/315-autopilot-помнит-stop-и-правки-очереди-после-перезапуска.md#готово-когда)
- Риски и пробелы test-ов: дальность берётся из поля `far` строки `waiting-until`, а в journal прежней версии — из её времён. На настоящем сне Mac-а не проверено, test-ы идут на своих часах.

## 8. Что сознательно не меняли

- Ticket-ы, которые остановленная Wave оставила в работе, Run после Stop не возобновляет: по ADR-0051 они за человеком.
- `src/main/agent/continuity.ts` и `src/main/agent/orchestrator.ts`: Session остановленного Run-а и так не получает «continue».
- Ожидания бюджета, Start window и повтора turn-а идут прежним путём.

## 9. Как проверено

- `test/contract/autopilot-faults-restart-asked.test.ts`: 30 test-ов — выход, Update, shutdown и crash. До правки 25 из 29 были красными.
- 14 mutant-ов: на Stop, на crash без `run-suspended`, на правки очереди и на ожидание Limits — все красные. Один сначала выжил: не было
  test-а на Run, который заканчивается сам в момент выхода. Test добавлен.
- Полный gate локально не запускался: полный run — в CI.

## Проверить себя

### 1. Почему одного `run-stopped` на выходе мало?
Ответ: при crash worfy ничего не успевает записать. В journal остаётся только `run-stopping`, и закончить Run может лишь следующий старт.
Строки: `src/main/autopilot/run.ts:2309-2319`, `src/shared/autopilot/checkpoint.ts:218-220`

### 2. Что останется в очереди, если человек убрал Epic, вернул его, и worfy закрылся?
Ответ: очередь прежняя. Вторая `queue-edited` пуста, а при чтении journal действует последняя.
Строки: `src/main/autopilot/run.ts:1831-1834`

### 3. Чем восстановленное ожидание Limits отличается от ожидания бюджета?
Ответ: оно идёт через `LimitsWait` Run-а, поэтому дальнее отпускает keep-awake и слушает Auto-continue. Ожидание бюджета держит keep-awake.
Строки: `src/main/autopilot/run.ts:2804-2808`
