# Code story — worfy-polish 183: Пауза Project-а: ничего нового не стартует, идущие turn-ы доходят до конца

Kind: pr · Epic: worfy-polish · Ticket: 183 · PR: - · Language: ru

## 1. Что было не так

Мягко остановить можно было только Run Autopilot-а. Паузы на весь Project не было, и в нём сами стартовали три механизма:
продолжение Session после перезапуска worfy, Auto-continue и Wake the Orchestrator у Assistant-а.

- Требование: [Что происходит](../issues/183-пауза-project-а.md#что-происходит)

## 2. Пауза — это файл, который есть

Code: `src/main/projects/pause.ts:27-38` · key lines: 31, 34, 36

```ts
export function readPaused(dataDir: string): boolean {
  const file = join(dataDir, PAUSE_FILE)
  try {
    // lstat, not existsSync: existsSync answers false for a file that cannot be looked at, too.
    lstatSync(file)
    return true
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return false
    console.warn(`[projects] ${file} could not be looked at; the Project counts as paused`, error)
    return true
  }
}
```

- Что делает: отвечает, на паузе ли Project, не читая файл: файл есть — пауза; «файла нет» — не пауза; любой другой
  ответ — пауза и строка в log.
- Почему здесь: файл лежит в папке данных Project-а, чтобы пауза пережила перезапуск. Почему смотрят на наличие, а не на
  содержимое, записано в «Итоге» Ticket-а: оборванный файл или файл более новой версии не должен снять паузу сам.
- Без него: оборванная запись или новый формат молча вернули бы Project к работе.
- Требование: [Что строить](../issues/183-пауза-project-а.md#что-строить)
- Риски и пробелы test-ов: ветка «нельзя посмотреть» проверена путём с нулевым байтом, а не папкой без прав.

## 3. Продолжение после перезапуска спрашивает дважды

Code: `src/main/agent/continuity.ts:751-756` · key lines: 751, 753, 754

```ts
    let held = reason === null && this.paused(project.id)
    if (reason === null && !held) {
      reason = await this.previousGone(project, record)
      held = reason === null && this.paused(project.id)
    }
    if (held) reason = PAUSED_REASON
```

- Что делает: на паузе не ждёт и не останавливает прежний процесс; после ожидания спрашивает ещё раз, прямо перед
  стартом. Удержанная Session получает чип с Continue и остаётся в записи.
- Почему здесь: Ticket называет этот файл. Проверка в момент старта записана в «Итоге»: паузу могут нажать, пока worfy
  ждёт прежний процесс.
- Без него: Session стартовала бы после перезапуска на паузе или после нажатия, сделанного во время ожидания.
- Требование: [Готово, когда](../issues/183-пауза-project-а.md#готово-когда)
- Риски и пробелы test-ов: нажатие между последней проверкой и открытием Session старт не останавливает — так и задумано,
  это старт, уже начатый. На настоящем перезапуске приложения не проверено, это ручной пункт.

## 4. Снятие паузы решает заново

Code: `src/main/agent/continuity.ts:461-474` · key lines: 464, 466, 470, 473

```ts
  async resume(projectId: string): Promise<ContinuityOutcome[]> {
    if (this.paused(projectId)) return []
    const claim = this.claim(projectId)
    const waits = claimHolds(claim)
    const mine = this.held.filter((each) => each.projectId === projectId)
    const left = mine.filter((each) => waits !== null && each.kind === 'orchestrator')
    const taken = mine.filter((each) => !left.includes(each))
    this.held = this.held.filter((each) => !taken.includes(each))
    // Asked of all before the first goes on: a message of worfy's own is work of the Orchestrator too.
    const judged = taken.map((each) => {
      const owned = claim === 'owns' && each.kind === 'orchestrator'
      const why = each.again === null ? QUEUE_BACK_REASON : owned ? RUN_TOOK_REASON : WORKED_REASON
      return { each, again: !owned && this.untouched(each) ? each.again : null, why }
    })
```

- Что делает: для каждой удержанной Session спрашивает, работал ли в ней человек, и продолжает остальные по тем же
  правилам, что при старте. Orchestrator, в котором работали, получает не сообщение, а свою очередь, удержанной. Если
  продолжить не вышло, очередь ждёт следующего случая, а на чип идёт настоящая причина. Пока прерванный Run ждёт Resume
  или Discard или о нём ещё неизвестно, Orchestrator ждёт целиком. Идущий Run занимает его место, и report это называет.
- Почему здесь: рядом с решением при старте, чтобы правило было одно. Ticket требует, чтобы снятие вернуло всё как было.
- Без него: после снятия Session так и стояла бы, человек получил бы второе сообщение в Session, которую уже продолжил
  сам, или потерял бы очередь, поставленную до перезапуска.
- Требование: [Что строить](../issues/183-пауза-project-а.md#что-строить)
- Риски и пробелы test-ов: следующий случай — снятие паузы, Resume, Discard или конец Run-а, перемена списка Project-ов или конец turn-а
  Orchestrator-а; таймера нет.

## 5. Очередь до перезапуска не мешает Run-у

Code: `src/main/agent/continuity.ts:509-534` · key lines: 515, 520, 524, 532

```ts
  private async giveBack(queue: WaitingQueue): Promise<string | null> {
    const { project, record } = queue
    const claimed = (): string | null => {
      const claim = this.claim(project.id)
      return claim === 'owns' ? RUN_OWNS_REASON : claimHolds(claim)
    }
    let reason = claimed()
    try {
      if (reason === null) {
        const session = await this.deps.orchestrator(project.id)
        // Asked again: opening takes a moment.
        reason = claimed()
        if (reason === null) {
          deliverRestart(session, queue.delivery)
          // At once, before the record is written with the same queue twice.
          this.deps.release?.(project.id, record.nodeId)
          return null
        }
      }
    } catch (error) {
      reason = messageOf(error)
      this.log(`worfy: the queue of the Orchestrator of ${project.id} of before the restart could not be given back: ${reason}`)
    }
    this.keepQueue(queue)
    return reason
  }
```

- Что делает: отдаёт очередь удержанной, только когда ни один Run не претендует на Orchestrator; спрашивает до открытия и
  после. Иначе очередь остаётся ждать, в памяти и в файле.
- Почему здесь: «Итог» Ticket-а: где состояние неясно, worfy сам ничего не шлёт и оставляет то, что есть.
- Без него: отданная до продолжения Run-а очередь делала Orchestrator занятым, и Run ждал его без конца.
- Требование: [Что строить](../issues/183-пауза-project-а.md#что-строить)
- Риски и пробелы test-ов: на настоящем перезапуске посреди Run-а не проверено.

## 6. Очередь до перезапуска ждёт в файле, пока человек работает

Code: `src/main/agent/live-sessions.ts:305-310` · key lines: 308, 309

```ts
  private workedAgain(held: Map<string, LiveSession> | undefined, owner: Owner): void {
    const record = held?.get(owner.nodeId)
    if (held === undefined || record === undefined) return
    if (owner.kind !== 'orchestrator' || record.queue.items.length === 0) held.delete(owner.nodeId)
    else held.set(owner.nodeId, { ...record, state: 'idle', queue: { items: record.queue.items, held: true } })
  }
```

- Что делает: когда на Node удержанной записи снова работают, запись теряет сообщение о перезапуске, а очередь
  Orchestrator-а остаётся отдельной записью, удержанной. Turn человека пишется рядом, без отметки паузы.
- Почему здесь: Ticket называет этот файл; worfy пишет `live-sessions.json` только отсюда, это сказано в начале файла.
- Без него: первое же сообщение человека на паузе стирало бы очередь, и второй перезапуск терял бы её насовсем.
- Требование: [Что строить](../issues/183-пауза-project-а.md#что-строить)
- Риски и пробелы test-ов: записи, которым правила отказали при старте, второй перезапуск по-прежнему теряет — названо в
  «Итоге».

## 7. Auto-continue держит сработавшее ожидание

Code: `src/main/agent/orchestrator-continue.ts:437-454` · key lines: 437, 438, 449, 451

```ts
    if (wait !== null && this.deps.paused?.(entry.projectId) === true) {
      entry.held = wait
      this.notice(entry, 'worfy: the Project is paused; the continuation goes when it is resumed', () => this.waiting(entry))
      return null
    }
    return session
  }

  /** A Project was paused or resumed: the wait whose time came during a pause that is lifted now fires once more, if it still goes on. */
  private pauseChanged(): void {
    for (const entry of this.entries.values()) {
      const held = entry.held
      if (held === null || this.deps.paused?.(entry.projectId) === true) continue
      entry.held = null
      if (held.kind === 'retry') this.retryFired(entry, held.id)
      else this.limitsFired(entry, held.id)
    }
  }
```

- Что делает: пауза не отменяет ожидание, а запоминает его; снятие проводит его через те же условия ещё раз. `wait` равен
  null, когда продолжение просит человек (Retry now), — его пауза не держит.
- Почему здесь: Ticket называет этот файл; `ready` — последняя проверка перед отправкой.
- Без него: таймер, поставленный до паузы, послал бы продолжение на паузе, или снятие не вернуло бы ожидание.
- Требование: [Что строить](../issues/183-пауза-project-а.md#что-строить)
- Риски и пробелы test-ов: строка о паузе живёт только в идущем приложении, как все строки worfy в transcript-е.

## 8. Assistant не будит на паузе, человек — может

Code: `src/main/assistant/actions/closed-list.ts:198-202` · key lines: 200

```ts
    const session = this.deps.session(item.subject.id)
    if (session === null) return refuse('no-target')
    if (request.by !== 'user' && this.deps.paused?.(item.projectId) === true) return refuse('paused')
    if (session.unattended) return refuse('run-owns')
    if (session.state !== 'idle') return refuse('busy')
```

- Что делает: отказывает worfy и Assistant-у с причиной `paused`; нажатие человека проходит.
- Почему здесь: Ticket называет этот файл; это единая проверка обоих действий закрытого списка.
- Без него: Assistant будил бы Orchestrator на паузе, а человек не понял бы из журнала почему.
- Требование: [Готово, когда](../issues/183-пауза-project-а.md#готово-когда)
- Риски и пробелы test-ов: запись в журнале та же, что у прочих отказов; частота повторных отказов Assistant-а не
  проверялась отдельно.

## 9. Что сознательно не меняли

Идущий Run Autopilot-а пауза не трогает: у него свой Stop. Прерванный перезапуском Run ждёт снятия. Запуска Schedules в коде
ещё нет, их собственная пауза по spec остаётся. Опись файлов данных в ADR-0005 и русские feature pages не правились.

## 10. Как проверено

- Красный test сначала: три файла трёх механизмов — exit 1, 18 failed.
- После review: новые test-ы на коде до правок красные (круги 2, 3 и 4 — 20, 30 и 26 failed); с правками — exit 0.
- Contract- и unit-файлы затронутых модулей — exit 0 (круг 4: 56 и 77 файлов, 1153 и 1617 passed).
- `pnpm typecheck` — exit 0; `pnpm lint` — exit 0.
- Мутанты своего кода: 11, 35, 38 и 25 по кругам, все красные.
- Не проверено: вид кнопки в приложении и e2e, ручной пункт.

## Проверить себя

1. Почему пауза определяется наличием файла, а не его содержимым?
   - Ответ: оборванный файл или файл более новой версии иначе снял бы паузу сам; так он её держит и ничего не блокирует.
   - Строки: `src/main/projects/pause.ts:27-38`
2. Зачем продолжение после перезапуска спрашивает паузу второй раз?
   - Ответ: между первой проверкой и стартом worfy ждёт прежний процесс, и паузу могут нажать за это время.
   - Строки: `src/main/agent/continuity.ts:751-756`
3. Почему `untouched` спрашивают у всех удержанных до первого продолжения?
   - Ответ: сообщение самого worfy тоже считается работой Orchestrator-а, и следующее удержанное в нём было бы пропущено.
   - Строки: `src/main/agent/continuity.ts:469-474`

## 11. Что нашёл review и что осталось

> VERIFIED
>
> Head f5659598a. Four rounds. Round 1 (correctness, tests, docs) and round 2 (correctness) REJECTED; docs VERIFIED in round 2. Round 3 (e991c034d): tests VERIFIED, correctness REJECTED for one high: with a Run a restart had cut off and nobody had resumed or discarded, lifting the pause dropped the interrupted turn of the Orchestrator with a false reason. Round 4 (f5659598a, narrow, the delta only): both VERIFIED; 7 of 8 mutants of the delta are red, the eighth stands for a state the code does not reach.
>
> Changed in round 4: a Run that only waits for Resume or Discard is told apart from a running one; while it waits, the turn, the queue and the held Wave of the Orchestrator stay held with the true reason, at the lift and at the next start; Discard lets them go on, Resume reports what is not continued; a refused Resume changes nothing; an exception while reading the cut-off Runs leaves no permanent wait; a queue survives an Orchestrator that does not open at the start.
>
> Noted (low, no ticket): a Resume refused after its checks by the unattended setting may report the turn as taken over by the Run; the line "interrupted" is logged on each idle Orchestrator and each change of the Project list while a Run waits; the claim answer is a spy in the tests of the hold, the real one is tested apart.
> Not verified: a live restart with a really interrupted Run; live Codex; Windows by hand (the CI jobs cover it); the button in the app (the ticket's manual item).
>
> Review depth: high — the ticket's line
> Review tokens: 447k subagent tokens of round 4 as reported (cumulative)
