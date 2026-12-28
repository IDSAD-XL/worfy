# Code story — worfy-polish 567: Autopilot: Cancel после «Start now» бережёт ход человека, и пять мелких остатков 535

Kind: pr · Epic: worfy-polish · Ticket: 567 · PR: - · Language: ru

## 1. Что было не так

Человек нажимал Start now, worfy ещё раз спрашивал Vendor, а в это время в другом окне нажимали Cancel. Run
заканчивался, но ход человека и его фоновые задачи уже были прерваны. Ещё три мелочи: свою уборку очереди run принимал за
действие человека, пометка Unknown side effects жила и после закрытия Ticket, а остаток старше 30 run-ов пропадал.

- Требование: [Что делаем](../issues/567-cancel-после-start-now-и-остатки-535.md#что-делаем)

## 2. Отмену спрашивают прямо перед прерыванием

Code: `src/main/autopilot/run.ts:2071-2084` · key lines: 2077, 2079

```ts
      const cancelled = (): boolean => run.stopRequested || run.forceRequested || this.quitting
      let halts = false as boolean
      let taken: { view: OrchestratorView; killed: BackgroundTask[] } | null | undefined = null
      try {
        taken = await this.deps.orchestrators.takeNow?.(run.projectId, approval, this.deps.haltTurnMs, () => {
          // The Vendor was asked once more meanwhile (worfy-polish ticket 567).
          if (cancelled()) return false
          halts = true
          this.activateApproval(run)
          // A stopped run that still waited for this Session's tasks: its wait ends here, with no line of
          // its own, before the Session's process closes.
          this.takeOvers.get(run.projectId)?.()
          return true
        })
```

- Что делает: даёт `takeNow` вопрос «продолжать?». Orchestrator задаёт его последним, перед прерыванием хода; на «нет» он
  ничего не трогает и отвечает `null`, а run заканчивается `start-cancelled`. На «да» новый run берёт себе и правило
  Auto-approval, и Session прежнего run-а.
- Почему здесь: Ticket требует спрашивать отмену прямо перед `halt`. Между вопросом и прерыванием нет ни одного `await`,
  поэтому Cancel не может попасть в промежуток.
- Без него: Cancel во время второго вопроса к Vendor прерывал бы ход человека и его фоновые задачи.
- Требование: [Что делаем](../issues/567-cancel-после-start-now-и-остатки-535.md#что-делаем)
- Риски и пробелы test-ов: Cancel, который пришёл уже после прерывания, ход не вернёт; если новый процесс при этом не
  запустился, run говорит `start-refused` и почему. Настоящий Vendor не запускался, в test-е отвечает поддельный.

## 3. Своя уборка очереди

Code: `src/main/autopilot/run.ts:4939-4944` · key lines: 4942

```ts
      for (const item of session.queued().items) {
        if (item.run !== id) continue
        // Not a person's act (queueChanged): the gate queue's turn may follow this stop of the cycle (worfy-polish ticket 567).
        run.waiting = run.waiting.filter((each) => each.id !== item.id)
        session.removeQueued(item.id)
      }
```

- Что делает: убирает id своего сообщения из `run.waiting` до того, как убирает само сообщение.
- Почему здесь: событие `queue` приходит уже из `removeQueued`, и `queueChanged` сравнивает очередь с `run.waiting`.
- Без него: run решал бы, что сообщение убрал человек, и заканчивался, пока ход gate queue ещё идёт.
- Требование: [Что делаем](../issues/567-cancel-после-start-now-и-остатки-535.md#что-делаем)
- Риски и пробелы test-ов: проверено на поддельной Session с тем же порядком событий.

## 4. Пометка уходит вместе с закрытым Ticket

Code: `src/main/autopilot/run.ts:3792-3796` · key lines: 3794

```ts
  private async closeMarks(run: Run, tickets: WorkflowModel['tickets']): Promise<void> {
    const closed = closedMarks(run.marks, tickets)
    run.marks = run.marks.filter((mark) => !closed.includes(mark))
    for (const mark of closed) for (const fields of closedLines(mark, tickets)) await this.write(run, fields, mark.epic)
  }
```

- Что делает: снимает пометки Tickets, которые стали `done`, на любом Epic, и пишет об этом строку `ticket-status`.
- Почему здесь: `statusChanges` видит только Epic, на котором run стоит, а пометки бывают и на других. Строку читает
  `checkpoint.ts`, поэтому следующий старт пометку не вернёт.
- Без него: пометка закрытого Ticket возвращалась бы из журналов при каждом старте.
- Требование: [Что делаем](../issues/567-cancel-после-start-now-и-остатки-535.md#что-делаем)
- Риски и пробелы test-ов: `done` только в невлитой ветке пометку не снимает, его строка несёт `inBranch`. Если Ticket
  закрыли, когда ни один run не идёт, пометку снимет только следующий старт; до него о ней не спрашивают (шаг 5).

## 5. О закрытом Ticket не спрашивают

Code: `src/shared/asks/asks.ts:433-436` · key lines: 435

```ts
    for (const left of autopilot.unknownSideEffects) {
      // Closed since, while no run went on to take its mark off (worfy-polish ticket 567): nothing to ask.
      if (sources.tickets.some((ticket) => ticket.epic === left.epic && ticket.num === left.ticket && isDone(ticket))) continue
      push({
```

- Что делает: пропускает вопрос «Calls without a result» для Ticket, который Autopilot считает закрытым.
- Почему здесь: после остановки run-а и после запуска worfy пометку в состоянии снять некому, а статусы всех Tickets у
  «Needs you» уже есть.
- Без него: вопрос о давно закрытом Ticket висел бы в «Needs you» до следующего старта Autopilot.
- Требование: [Что делаем](../issues/567-cancel-после-start-now-и-остатки-535.md#что-делаем)
- Риски и пробелы test-ов: если Ticket снова открыть до старта, вопрос вернётся. Окно приложения не запускалось.

## 6. Остаток читается из всех журналов

Code: `src/main/autopilot/journal.ts:348-350` · key lines: 349

```ts
export async function readPastRuns(project: string, options: ReadRunsOptions = {}): Promise<JournalEvent[][]> {
  return (await readRuns(project, options)).map(({ events }) => events)
}
```

- Что делает: отдаёт события всех run-ов Project-а, от новых к старым.
- Почему здесь: Ticket предлагал не считать отменённые старты и всегда читать последний run каждого Epic. Этого мало:
  последним на Epic может быть отменённый старт, а остаток записан в журнале более раннего run-а. `listRuns` и так читает
  все файлы.
- Без него: после 30 отменённых стартов кнопка Autopilot обещала бы Tickets, которых run не возьмёт.
- Требование: [Что делаем](../issues/567-cancel-после-start-now-и-остатки-535.md#что-делаем)
- Риски и пробелы test-ов: 500 журналов по 1 МБ занимают вдвое больше памяти, чем раньше, а читаются столько же.

## 7. Правило I3 о строках статуса

Code: `test/autopilot-invariants.ts:196-196` · key lines: 196

```ts
    if (event.state === 'done') return !(hadMark && (merged || (before === undefined && begun === 'run-started')))
```

- Что делает: разрешает лишнюю строку `done` для Ticket с пометкой: сразу после `run-started` и после merge ветки, в
  которой он уже был `done`.
- Почему здесь: I3 требует ровно одну строку на одну смену статуса, а первая смена случилась до run-а, вторая строки `Status:` не меняет.
- Без него: проверка краснела бы на верном журнале.
- Требование: [Что делаем](../issues/567-cancel-после-start-now-и-остатки-535.md#что-делаем)
- Риски и пробелы test-ов: I3 различает Tickets по номеру без Epic, как и раньше.

## 8. Что сознательно не меняли

Оценка длительности Wave по-прежнему считается по 30 последним run-ам. Правило «ход, очередь и задачи человека не
трогаются, пока run ждёт» из ADR-0099 не менялось, теперь оно выполняется и в этом промежутке.

## 9. Как проверено

Test-ы обоих кругов на прежнем коде красные (exit 1), с правкой exit 0. Все test-файлы Autopilot, Orchestrator-а и «Needs you»,
`types.sh` и eslint по изменённым файлам — exit 0. 39 мутантов красные; два сначала выжили, и для них добавлены test-ы.
gate fast, e2e, окно приложения, Windows и настоящий Vendor не запускались.

## Проверить себя

1. Cancel пришёл, пока Start now спрашивает Vendor, а Vendor затем отказал. С какой причиной закончится run?
   - Ответ: `start-cancelled`. Отмена важнее отказа, и сообщения об отказе человек не получит.
   - Строки: `src/main/autopilot/run.ts:2071-2084`
2. Почему id уходит из `run.waiting` до `removeQueued`, а не после?
   - Ответ: событие `queue` приходит внутри `removeQueued`. К этому моменту run уже должен считать сообщение своей уборкой.
   - Строки: `src/main/autopilot/run.ts:4939-4944`
