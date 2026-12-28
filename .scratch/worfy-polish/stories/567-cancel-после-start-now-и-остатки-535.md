# Code story — worfy-polish 567: Autopilot: Cancel после «Start now» бережёт ход человека, и пять мелких остатков 535

Kind: pr · Epic: worfy-polish · Ticket: 567 · PR: - · Language: ru

## 1. Что было не так

Человек нажимал Start now, worfy ещё раз спрашивал Vendor, а в это время в другом окне нажимали Cancel. Run
заканчивался, но ход человека и его фоновые задачи уже были прерваны. Ещё три мелочи: свою уборку очереди run принимал за
действие человека, пометка Unknown side effects жила и после закрытия Ticket, а остаток старше 30 run-ов пропадал.

- Требование: [Что делаем](../issues/567-cancel-после-start-now-и-остатки-535.md#что-делаем)

## 2. Отмену спрашивают прямо перед прерыванием

Code: `src/main/autopilot/run.ts:2067-2076` · key lines: 2071

```ts
      const cancelled = (): boolean => run.stopRequested || run.forceRequested
      try {
        const taken = await this.deps.orchestrators.takeNow?.(run.projectId, approval, this.deps.haltTurnMs, () => {
          // The Vendor was asked once more meanwhile (worfy-polish ticket 567).
          if (cancelled()) return false
          // A stopped run that still waited for this Session's tasks: its wait ends here, with no line of
          // its own, before the Session's process closes.
          this.takeOvers.get(run.projectId)?.()
          return true
        })
```

- Что делает: даёт `takeNow` вопрос «продолжать?». Orchestrator задаёт его последним, перед прерыванием хода; на «нет» он
  ничего не трогает и отвечает `null`, а run заканчивается `start-cancelled`.
- Почему здесь: Ticket требует спрашивать отмену прямо перед `halt`. Между вопросом и прерыванием нет ни одного `await`,
  поэтому Cancel не может попасть в промежуток.
- Без него: Cancel во время второго вопроса к Vendor прерывал бы ход человека и его фоновые задачи.
- Требование: [Что делаем](../issues/567-cancel-после-start-now-и-остатки-535.md#что-делаем)
- Риски и пробелы test-ов: Cancel, который пришёл уже после прерывания, ход не вернёт. Настоящий Vendor не
  запускался, в test-е отвечает поддельный.

## 3. Своя уборка очереди

Code: `src/main/autopilot/run.ts:4927-4932` · key lines: 4930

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

Code: `src/main/autopilot/run.ts:3780-3784` · key lines: 3782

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
- Риски и пробелы test-ов: если Ticket закрыли, когда ни один run не идёт, пометку снимет только следующий старт. Карточка
  её всё равно не рисует: она показывает пометку, только пока Ticket в работе.

## 5. Остаток читается из всех журналов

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
- Риски и пробелы test-ов: время старта с сотнями журналов не измерено.

## 6. Правило I3 о строках статуса

Code: `test/autopilot-invariants.ts:188-188` · key lines: 188

```ts
    if (event.state === 'done') return !(before === undefined && begun === 'run-started' && marked.has(`${event.epic}/${event.ticket}`))
```

- Что делает: разрешает run-у один раз сразу после `run-started` записать `done` для Ticket, на котором прежний run оставил
  пометку.
- Почему здесь: I3 требует ровно одну строку на одну смену статуса, а эта смена случилась до run-а.
- Без него: проверка краснела бы на верном журнале.
- Требование: [Что делаем](../issues/567-cancel-после-start-now-и-остатки-535.md#что-делаем)
- Риски и пробелы test-ов: I3 различает Tickets по номеру без Epic, как и раньше.

## 7. Что сознательно не меняли

Оценка длительности Wave по-прежнему считается по 30 последним run-ам. Правило «ход, очередь и задачи человека не
трогаются, пока run ждёт» из ADR-0099 не менялось, теперь оно выполняется и в этом промежутке.

## 8. Как проверено

Test-ы пунктов 1–4 на прежнем коде красные (exit 1), с правкой exit 0. Все test-файлы Autopilot и Orchestrator-а, `types.sh`
и eslint по изменённым файлам — exit 0. 26 мутантов красные; один сначала выжил, и для него добавлен test. gate fast, e2e,
окно приложения, Windows и настоящий Vendor не запускались.

## Проверить себя

1. Cancel пришёл, пока Start now спрашивает Vendor, а Vendor затем отказал. С какой причиной закончится run?
   - Ответ: `start-cancelled`. Отмена важнее отказа, и сообщения об отказе человек не получит.
   - Строки: `src/main/autopilot/run.ts:2067-2076`
2. Почему id уходит из `run.waiting` до `removeQueued`, а не после?
   - Ответ: событие `queue` приходит внутри `removeQueued`. К этому моменту run уже должен считать сообщение своей уборкой.
   - Строки: `src/main/autopilot/run.ts:4927-4932`
