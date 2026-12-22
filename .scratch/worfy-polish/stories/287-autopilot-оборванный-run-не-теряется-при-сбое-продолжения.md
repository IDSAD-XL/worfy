# Code story — worfy-polish 287: Autopilot: сбой при продолжении оборванного Run-а оставляет Resume и Discard

Kind: pr · Epic: worfy-polish · Ticket: 287 · PR: - · Language: ru

## 1. Что было не так

Продолжение оборванного Run-а после перезапуска могло потерять его четырьмя путями: ошибка при старте не оставляла Resume и
Discard, отказ после ожидания занятого Orchestrator-а заканчивал Run насовсем, выход приложения писал `run-continued`, а
вопрос к Linked machine уходил раньше соединения.

- Требование: [Что происходит](../issues/287-autopilot-оборванный-run-не-теряется-при-сбое-продолжения.md#что-происходит)

## 2. Ошибка продолжения оставляет Run оборванным

Code: `src/main/autopilot/run.ts:2201-2207` · key lines: 2207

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
- Риски и пробелы test-ов: после снятия паузы проекта идёт тот же путь, со своим test-ом.

## 3. Отказ после ожидания помнит время и причину обрыва

Code: `src/main/autopilot/run.ts:2448-2458` · key lines: 2449, 2456

```ts
    const cutAt = cut.checkpoint.cutOff ?? { after: 'crash' as const, at: new Date(run.startedAt).toISOString() }
    await this.write(run, { kind: 'continue-refused', after: cutAt.after, cutAt: cutAt.at, message: clipLastText(message) })
    const now = await this.lastRun(projectId)
    run.stoppedAt = Date.now()
    run.done = true
    if (this.runs.get(projectId) === run) this.runs.delete(projectId)
    const same = now !== null && now.checkpoint.run === cut.checkpoint.run && now.checkpoint.cutOff !== null
    // The time and the cause of the cut stay the restart's, also when the line could not be written.
    this.leaveCutOff(projectId, same ? { checkpoint: { ...now.checkpoint, cutOff: cut.checkpoint.cutOff }, events: now.events, message: null } : cut, run.stopUnwritten ? stopUnwrittenText(message) : message)
    run.finish()
  }
```

- Что делает: пишет в journal `continue-refused` с временем и причиной обрыва и снова ставит Run в `cutOff`; `run-stopped` не пишется.
- Почему здесь: память не переживает второй перезапуск, а checkpoint без этой строки принял бы отказ за новый обрыв «только что».
- Без него: Run, оборванный пять часов назад, после отказа и ещё одного перезапуска шёл бы дальше сам.
- Требование: [Готово, когда](../issues/287-autopilot-оборванный-run-не-теряется-при-сбое-продолжения.md#готово-когда)
- Риски и пробелы test-ов: старая версия worfy строку пропускает и считает Run оборванным сбоем на строке перед ней.

## 4. Выход приложения во время чтения отметок

Code: `src/main/autopilot/run.ts:2549-2552` · key lines: 2550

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

## 5. Сначала journal-ы всех проектов, потом одно ожидание

Code: `src/main/autopilot/run.ts:2165-2173` · key lines: 2169, 2171

```ts
  async readCutOffs(projectIds: readonly string[]): Promise<void> {
    this.atStart = new Set(projectIds)
    for (const projectId of projectIds) {
      // One that fails stops neither the others nor continueCutOff, which throws it.
      await this.look(projectId).catch(() => undefined)
      const cut = this.cutOffs.get(projectId)
      if (cut !== undefined) this.takeUp(projectId, cut)
    }
  }
```

- Что делает: до первого продолжения читает journal каждого проекта; Run, который пойдёт сам, сразу виден с Resume и Discard.
- Почему здесь: ожидание Linked machines (до `LINK_WAIT_MS`, 5 секунд) идёт один раз, и второй проект не должен его пережидать непрочитанным.
- Без него: start человека во втором проекте проходил во время ожидания, и его оборванный Run оставался без Resume и Discard.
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
- После review добавлены test-ы на второй перезапуск, на два проекта и на решение человека во время ожидания.
- Снятие паузы в первые секунды тоже ждёт Linked machines; Run проекта, добавленного после запуска, виден с Resume и Discard.
- Mutant-ы: по одному на каждое правило выше — все красные.
- gate fast не запускался: полный run — CI.

## Проверить себя

### 1. Почему отказ после ожидания не пишет `run-stopped`?
Ответ: Journal без `run-stopped` — это оборванный Run, и Resume возможен; `continue-refused` говорит, с какого времени.
Строки: `src/main/autopilot/run.ts:2448-2458`

### 2. Почему journal-ы всех проектов читаются до ожидания Linked machines?
Ответ: пока journal не прочитан, никто не знает об оборванном Run-е, и start человека прошёл бы мимо него.
Строки: `src/main/autopilot/run.ts:2165-2173`
