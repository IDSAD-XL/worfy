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

Code: `src/main/agent/continuity.ts:555-575` · key lines: 555, 558, 571, 572

```ts
    let held = reason === null && this.paused(project.id)
    if (reason === null && !held) {
      reason = await this.previousGone(project, record)
      held = reason === null && this.paused(project.id)
    }
    if (held) reason = PAUSED_REASON

    const said = cause === 'update' ? `worfy: restarted at ${at} (update)` : `worfy: restarted at ${at}`
    const after = [text === null ? `${said}; the queue is back` : `${said}, sent "continue"`]
    if (reason !== null) {
      this.log(`worfy: the Session of ${record.nodeId} (${project.id}) was not continued: ${reason}`)
      if (record.kind === 'session-node') {
        const delivery: RestartDelivery = { text, queue, before: [`worfy: not continued: ${reason}`], after }
        this.deps.interrupted(project.id, record.nodeId, { at: startedAt, reason, sessionId, delivery })
      }
      if (held) {
        this.held.push({ projectId: project.id, nodeId: record.nodeId, kind: record.kind, sessionId, again: () => this.one(project, record, startedAt, updatedAt, true) })
        this.deps.hold?.(project.id, record)
      }
      return done('interrupted', reason)
    }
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

Code: `src/main/agent/continuity.ts:387-407` · key lines: 388, 392, 398, 403

```ts
  async resume(projectId: string): Promise<ContinuityOutcome[]> {
    if (this.paused(projectId)) return []
    const taken = this.held.filter((each) => each.projectId === projectId)
    this.held = this.held.filter((each) => each.projectId !== projectId)
    // Asked of all before the first goes on: a message of worfy's own is work of the Orchestrator too.
    const judged = taken.map((each) => ({ each, untouched: this.untouched(each) }))
    const outcomes: ContinuityOutcome[] = []
    for (const { each, untouched } of judged) {
      const { nodeId, kind } = each
      let outcome: ContinuityOutcome = { projectId, nodeId, kind, outcome: 'skipped', reason: 'it has worked since, started by hand' }
      try {
        if (untouched) outcome = await each.again()
      } catch (error) {
        this.log(`worfy: the Session of ${nodeId} (${projectId}) was not continued after the pause: ${messageOf(error)}`)
        outcome = { ...outcome, reason: messageOf(error) }
      }
      if (outcome.reason !== PAUSED_REASON) this.deps.release?.(projectId, nodeId)
      outcomes.push(outcome)
    }
    return outcomes
  }
```

- Что делает: для каждой удержанной Session спрашивает, работал ли в ней человек, и продолжает остальные по тем же
  правилам, что при старте. Если паузу нажали снова, не начатое остаётся удержанным.
- Почему здесь: рядом с решением при старте, чтобы правило было одно. Ticket требует, чтобы снятие вернуло всё как было.
- Без него: после снятия Session так и стояла бы, или человек получил бы второе сообщение в Session, которую уже продолжил сам.
- Требование: [Что строить](../issues/183-пауза-project-а.md#что-строить)
- Риски и пробелы test-ов: Orchestrator, в котором человек работал, теряет очередь своей записи, как и раньше любой не
  продолженный.

## 5. Auto-continue держит сработавшее ожидание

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

## 6. Assistant не будит на паузе, человек — может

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

## 7. Что сознательно не меняли

Идущий Run Autopilot-а пауза не трогает: у него свой Stop. Прерванный перезапуском Run ждёт снятия. Запуска Schedules в коде
ещё нет, их собственная пауза по spec остаётся. Опись файлов данных в ADR-0005 и русские feature pages не правились.

## 8. Как проверено

- Красный test сначала: три файла трёх механизмов — exit 1, 18 failed.
- 28 contract-файлов затронутых модулей — exit 0 (665 passed, 1 skipped); 29 unit-файлов — exit 0 (759 passed).
- `pnpm typecheck` — exit 0; `pnpm lint` — exit 0.
- 11 мутантов своего кода: все красные; один сначала был зелёным, под него добавлен test.
- Не проверено: вид кнопки в приложении и e2e, ручной пункт.

## Проверить себя

1. Почему пауза определяется наличием файла, а не его содержимым?
   - Ответ: оборванный файл или файл более новой версии иначе снял бы паузу сам; так он её держит и ничего не блокирует.
   - Строки: `src/main/projects/pause.ts:27-38`
2. Зачем продолжение после перезапуска спрашивает паузу второй раз?
   - Ответ: между первой проверкой и стартом worfy ждёт прежний процесс, и паузу могут нажать за это время.
   - Строки: `src/main/agent/continuity.ts:555-559`
3. Почему `untouched` спрашивают у всех удержанных до первого продолжения?
   - Ответ: сообщение самого worfy тоже считается работой Orchestrator-а, и следующее удержанное в нём было бы пропущено.
   - Строки: `src/main/agent/continuity.ts:391-392`
