# Code story — worfy-polish 287: Autopilot: сбой при продолжении оборванного Run-а оставляет Resume и Discard

Kind: pr · Epic: worfy-polish · Ticket: 287 · PR: - · Language: ru

## 1. Что было не так

Продолжение оборванного Run-а после перезапуска могло потерять его четырьмя путями: ошибка при старте не оставляла Resume и
Discard, отказ после ожидания занятого Orchestrator-а заканчивал Run насовсем, выход приложения писал `run-continued`, а
вопрос к Linked machine уходил раньше соединения.

- Требование: [Что происходит](../issues/287-autopilot-оборванный-run-не-теряется-при-сбое-продолжения.md#что-происходит)

## 2. Ошибка продолжения оставляет Run оборванным

Code: `src/main/autopilot/run.ts:2149-2155` · key lines: 2155

```ts
  private async continueByItself(projectId: string, cut: CutOffRun): Promise<AutopilotState> {
    try {
      return await this.continueRun(projectId, cut)
    } catch (error) {
      // Another start or a Discard came first: that one decides.
      if (this.running(projectId) || cut.discarding === true) return this.state(projectId)
      return this.leaveCutOff(projectId, cut, messageOf(error))
```

- Что делает: ловит ошибку продолжения, которое никто не запускал рукой, и оставляет Run в `cutOff` с её текстом.
- Почему здесь: Ticket называет `continueCutOff`; проект к этому времени уже отмечен прочитанным.
- Без него: до следующего запуска worfy у Run-а нет ни Resume, ни Discard.
- Требование: [Готово, когда](../issues/287-autopilot-оборванный-run-не-теряется-при-сбое-продолжения.md#готово-когда)
- Риски и пробелы test-ов: после снятия паузы проекта идёт тот же путь, но отдельного test-а с ошибкой там нет.

## 3. Отказ после ожидания не заканчивает Run

Code: `src/main/autopilot/run.ts:2378-2391` · key lines: 2382, 2390

```ts
    // An event of its Session that still waits in the run's order writes no end.
    run.cycle = step(run.cycle, { type: 'stop', reason: 'start-refused' }).state
    this.leaveWait(run)
    await this.release(run, run.taken)
    const now = await this.lastRun(projectId)
    // The quit wrote its run-suspended meanwhile.
    if (run.done) return
    run.stoppedAt = Date.now()
    run.done = true
    if (this.runs.get(projectId) === run) this.runs.delete(projectId)
    const same = now !== null && now.checkpoint.run === cut.checkpoint.run && now.checkpoint.cutOff !== null
    // The time and the cause of the cut stay the restart's.
    this.leaveCutOff(projectId, same ? { checkpoint: { ...now.checkpoint, cutOff: cut.checkpoint.cutOff }, events: now.events, message: null } : cut, message)
    run.finish()
```

- Что делает: отпускает Orchestrator, перечитывает journal и снова ставит Run в `cutOff`; `run-stopped` не пишется.
- Почему здесь: Ticket называет `refuse()`: отказ временный, а `run-stopped` закрывает Run насовсем.
- Без него: Run заканчивался `start-refused`, и Resume был невозможен, хотя Epic потом свободен.
- Требование: [Готово, когда](../issues/287-autopilot-оборванный-run-не-теряется-при-сбое-продолжения.md#готово-когда)
- Риски и пробелы test-ов: каждая попытка добавляет `run-continued`, и правило часа их считает.

## 4. Выход приложения во время чтения отметок

Code: `src/main/autopilot/run.ts:2483-2486` · key lines: 2484

```ts
      // The quit came while the marks were read or the journal was opened: nothing of the Run has gone.
      if (this.quitting) {
        await this.closeApproval(run)
        return this.leaveCutOff(projectId, cut, QUITTING_MESSAGE)
```

- Что делает: ещё раз проверяет выход перед первой строкой в journal.
- Почему здесь: в `start()` такая проверка есть, а здесь между первой проверкой и записью стоят чтение и открытие файла.
- Без него: при выходе в journal попадал `run-continued`, и Wave уходила из закрывающегося приложения.
- Требование: [Готово, когда](../issues/287-autopilot-оборванный-run-не-теряется-при-сбое-продолжения.md#готово-когда)
- Риски и пробелы test-ов: открытие файла, который оборвал убитый worfy, по-прежнему дописывает в него перевод строки.

## 5. Ожидание первого соединения

Code: `src/main/autopilot/run.ts:2169-2177` · key lines: 2172

```ts
  private async waitForLinked(projectId: string, epic: string): Promise<void> {
    const met = this.linkedMet
    if (met === null) return
    this.linkWait ??= met(LINK_WAIT_MS).catch((error: unknown) => console.warn('[autopilot] could not wait for the Linked machines', error))
    this.starting.set(projectId, { epic, origin: null })
    try {
      await this.linkWait
    } finally {
      this.starting.delete(projectId)
```

- Что делает: перед первым продолжением ждёт Linked machines, один раз за запуск и не дольше `LINK_WAIT_MS` (5 секунд).
- Почему здесь: ждёт только продолжение само по себе; Resume человека не ждёт.
- Без него: вопрос о Run-ах уходил до соединения, и один Epic мог пойти на двух машинах.
- Требование: [Готово, когда](../issues/287-autopilot-оборванный-run-не-теряется-при-сбое-продолжения.md#готово-когда)
- Риски и пробелы test-ов: машина, которая соединяется дольше 5 секунд, не спрошена; две настоящие машины не проверялись.

## 6. Без Linked machine ожидания нет

Code: `src/main/link/first-connection.ts:39-41` · key lines: 40

```ts
export async function linkedMachinesMet(limitMs: number, link: MeetingLink = appMeetingLink): Promise<void> {
  if (!link.anyLinked()) return
  await new Promise<void>((resolve) => {
```

- Что делает: сразу отвечает, когда в файле связей нет ни одной машины.
- Почему здесь: файл есть до запуска связи; ожидание подключает `src/main/index.ts`, а не IPC, который правит соседний Ticket.
- Без него: каждый запуск с оборванным Run-ом ждал бы лишние 5 секунд.
- Требование: [Готово, когда](../issues/287-autopilot-оборванный-run-не-теряется-при-сбое-продолжения.md#готово-когда)
- Риски и пробелы test-ов: связь подменена; порядок запуска приложения держит чтение кода, а не test.

## 7. Как проверено

- `node scripts/vitest-electron.mjs test/contract/autopilot-faults-restart.test.ts test/unit/link-first-connection.test.ts` — exit 0, с `--repeats 9` тоже.
- До правки 7 новых test-ов были красными, среди них второй пункт Ticket-а: дефект воспроизвёлся.
- Mutant-ы: по одному на каждое правило выше — все красные.
- gate fast не запускался: полный run — CI.

## Проверить себя

### 1. Почему отказ после ожидания не пишет `run-stopped`?
Ответ: Journal без `run-stopped` — это оборванный Run, и Resume возможен; с ним Run закончен.
Строки: `src/main/autopilot/run.ts:2378-2391`

### 2. Почему Resume не ждёт Linked machine?
Ответ: его нажимает человек позже, а ожидание закрывает только окно сразу после запуска.
Строки: `src/main/autopilot/run.ts:2169-2177`
